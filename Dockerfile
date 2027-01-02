# syntax=docker/dockerfile:1
#
# Node services of the SentinelAuth monorepo. Pick one with --target:
#   api            the SentinelAuth API (runs db:setup, then serves on :3000)
#   dashboard      the tenant dashboard (Next.js, :3001)
#   reference-app  the Ledgerline demo app (Next.js, :3002)
#   docs           the documentation (static files, :8080)
# The AI engine has its own image: ai/Dockerfile.
#
# Each Node service runs as the unprivileged `node` user (uid 1000) from the base
# image, not root. It reads the files built here and writes only to stdout,
# except Next.js, which keeps a cache in .next (owned by `node` below).

FROM node:26-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
# Node 25 and later come without corepack. Same version as "packageManager" in
# package.json.
RUN npm install -g pnpm@10.33.0
WORKDIR /repo

# ── Dependencies (cached until a manifest or the lockfile changes) ──────────
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY api/package.json api/
COPY sdk/package.json sdk/
COPY dashboard/package.json dashboard/
COPY sample-app/package.json sample-app/
COPY reference-app/package.json reference-app/
COPY packages/types/package.json packages/types/
COPY packages/react/package.json packages/react/
COPY packages/create-sentinelauth/package.json packages/create-sentinelauth/
COPY packages/nextjs/package.json packages/nextjs/
COPY packages/nextjs/example/package.json packages/nextjs/example/
COPY packages/expo/package.json packages/expo/
COPY packages/node/package.json packages/node/
COPY docs-site/package.json docs-site/
# The documentation's tools are only in its own stage below.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter '!docs-site'

# ── Shared packages ─────────────────────────────────────────────────────────
FROM deps AS packages
COPY . .
RUN pnpm --filter @sentinelauth/types build \
 && pnpm --filter @sentinelauth/sdk build \
 && pnpm --filter @sentinelauth/react build

# ── API ─────────────────────────────────────────────────────────────────────
FROM packages AS api
RUN pnpm --filter @sentinelauth/api build
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
WORKDIR /repo/api
USER node
# Migrations, app role and RLS are idempotent: safe on every start.
CMD ["sh", "-c", "node dist/scripts/db-setup.js && exec node dist/index.js"]

# ── Dashboard ───────────────────────────────────────────────────────────────
FROM packages AS dashboard
# Inlined into the browser bundle at build time.
ARG NEXT_PUBLIC_API_URL=http://localhost:3000
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3001
ARG NEXT_PUBLIC_DASHBOARD_URL=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_DASHBOARD_URL=$NEXT_PUBLIC_DASHBOARD_URL
RUN pnpm --filter @sentinelauth/dashboard build
ENV NODE_ENV=production
EXPOSE 3001
WORKDIR /repo/dashboard
RUN chown -R node:node .next
USER node
# Started with node directly, so stop signals reach Next.js without pnpm between.
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3001"]

# ── Reference app (Ledgerline) ──────────────────────────────────────────────
FROM packages AS reference-app
ARG NEXT_PUBLIC_SENTINEL_API_URL=http://localhost:3000
ARG NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=
ARG NEXT_PUBLIC_SENTINEL_API_KEY=
ARG NEXT_PUBLIC_PRIVACY_URL=
ENV NEXT_PUBLIC_SENTINEL_API_URL=$NEXT_PUBLIC_SENTINEL_API_URL \
    NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=$NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY \
    NEXT_PUBLIC_SENTINEL_API_KEY=$NEXT_PUBLIC_SENTINEL_API_KEY \
    NEXT_PUBLIC_PRIVACY_URL=$NEXT_PUBLIC_PRIVACY_URL
RUN pnpm --filter reference-app build
ENV NODE_ENV=production
EXPOSE 3002
WORKDIR /repo/reference-app
RUN chown -R node:node .next
USER node
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3002"]

# ── Documentation ───────────────────────────────────────────────────────────
FROM deps AS docs-build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter docs-site
COPY . .
RUN pnpm --filter docs-site build

FROM caddy:2-alpine AS docs
COPY deploy/docs.Caddyfile /etc/caddy/Caddyfile
COPY --from=docs-build /repo/docs-site/dist /srv
# The image lets Caddy open ports below 1024. This one doesn't need to, and
# wouldn't start without that right (cap_drop in docker-compose.prod.yml).
RUN setcap -r /usr/bin/caddy
USER nobody
EXPOSE 8080
