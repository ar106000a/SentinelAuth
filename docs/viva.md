# Running SentinelAuth locally (viva guide)

Everything runs on one laptop: Postgres and Redis in Docker, the AI engine in
Python, and the API, dashboard and demo app with Node. Allow about 10 minutes
the first time (downloads), under a minute after that.

## Prerequisites

| Tool           | Version                               | Check               |
| -------------- | ------------------------------------- | ------------------- |
| Node.js        | 20+ (22 recommended)                  | `node -v`           |
| pnpm           | 10 (comes with Node through corepack) | `pnpm -v`           |
| Docker Desktop | running                               | `docker info`       |
| Python         | 3.11+                                 | `python3 --version` |

## 1. One-time setup

```bash
./scripts/setup-local.sh
```

It creates `.env` with fresh secrets, starts Postgres and Redis, installs
dependencies, builds the SDK packages, migrates the database (with row-level
security), trains the AI model and creates the demo accounts. It never
overwrites an existing `.env` or `reference-app/.env.local`, so it is safe to
re-run.

The demo sign-in details are printed once and saved to `.demo-credentials`
(gitignored):

- **Dashboard** tenant admin `admin@ledgerline.test`, its password, and its
  API key and public key.
- **Ledgerline** end user `demo@ledgerline.test` and their password.

## 2. Start the services

Four terminals, from the repository root:

```bash
cd ai && .venv/bin/uvicorn main:app --port 8000 --reload
```

```bash
pnpm --filter @sentinelauth/api dev
```

```bash
pnpm --filter @sentinelauth/dashboard dev
```

```bash
pnpm --filter reference-app dev
```

| What                | URL                                               |
| ------------------- | ------------------------------------------------- |
| API health          | http://localhost:3000/health                      |
| AI engine health    | http://localhost:8000/health (shows `xgboost-v2`) |
| Dashboard           | http://localhost:3001                             |
| Ledgerline demo app | http://localhost:3002                             |

Alternative, everything in Docker (slower to build, no hot reload):

```bash
REFERENCE_APP_API_KEY=<API key from .demo-credentials> docker compose --profile app up -d --build
```

## 3. Email: console or Gmail

One-time codes (email verification, password reset, risky-login step-up) go
through `EMAIL_TRANSPORT` in `.env`:

- `EMAIL_TRANSPORT=console` (default for local runs): the code is printed in the
  **API terminal**, e.g.
  `[email:console] mfa_challenge code for demo@ledgerline.test: 482913`.
  Works offline; nothing is sent.
- `EMAIL_TRANSPORT=gmail`: real email through the Gmail API. Also set
  `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` and
  `GMAIL_SENDER` in `.env` (the API refuses to start without them), then
  restart the API.

Production always uses Gmail: the API refuses `console` when `NODE_ENV=production`.

To switch for a demo, edit the line in `.env` and restart the API terminal.

## 4. Demo script

1. **Sign in to Ledgerline** (http://localhost:3002/login) as the demo user.
   Ordinary sign-ins from the same browser go straight through.
2. **Show adaptive MFA.** Open a private window (a new device for the risk
   engine), type a wrong password **four or five times**, then the right one.
   New device plus a burst of failures scores about 0.72, above the default
   0.7 threshold, so the form asks for the emailed code: copy it from the API
   terminal (console mode) or the inbox (Gmail mode). For a guaranteed step-up
   every time, lower the risk threshold on the dashboard's Settings page.
3. **Authenticator app.** Ledgerline → Settings → _Set up authenticator app_,
   scan the QR code, confirm a code. The next sign-in asks for the app code.
4. **Dashboard** (http://localhost:3001) as the tenant admin: risk logs with the
   score and features of each login, analytics, settings (risk threshold,
   allowed origins, token transport, custom domain), API keys.
5. **Session handling.** Reload the app: the session is restored silently.
   Sign out in one tab: the other tabs sign out too.

### Risk engine at a glance

The engine scores how unusual a sign-in is for _this_ user: how familiar the
hour is (relative to their own habits, so time zones don't matter), new
device, travel speed since the last login (impossible travel), failed
passwords in the last hour, many IPs hitting the account, missing device
fingerprint and long dormancy. Scores are probabilities; the tenant's risk
threshold (dashboard, default 0.7) decides when to ask for a second factor.
Reference scores are listed in `ai/model/metrics.json` and
`ai/AI_IMPLEMENTATION_DETAILS.md`.

## 5. Tests

```bash
pnpm --filter @sentinelauth/api test        # API (needs Postgres and Redis up)
pnpm --filter @sentinelauth/sdk test        # SDK
pnpm --filter @sentinelauth/react test      # React bindings
(cd ai && .venv/bin/python -m pytest -q tests)
```

## Design notes worth knowing

- **One session per tenant per browser.** All tabs of an app share one
  session (cross-tab locks and `BroadcastChannel`). Signing out anywhere signs
  out everywhere, and two users cannot be signed in to the same tenant in one
  browser profile at the same time. Deliberate: it is the behaviour users
  expect from a single app, and it avoids token races between tabs. Use a
  second browser profile to show two users side by side.
- **Custom domains can't be squatted.** Any number of tenants may _claim_ a
  domain; only the one that publishes its DNS TXT record gets it, and from then
  on nobody else can claim it.
- **Row-level security.** Every tenant query runs as a non-superuser role with
  RLS forced, and the API refuses to start if RLS is off.

## Troubleshooting

| Symptom                                          | Fix                                                                                                                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| API exits with `Invalid environment variables`   | Compare `.env` with `.env.example`; re-run the setup script for a fresh `.env` (move the old one away first).                                       |
| `FATAL: RLS is not enforced`                     | `pnpm --filter @sentinelauth/api db:setup`                                                                                                          |
| Every login asks for a code                      | Is the AI engine running? If it is down the API fails open with a score of 0.5, which is above some thresholds. Check http://localhost:8000/health. |
| Ledgerline says "SentinelAuth is not configured" | `reference-app/.env.local` is missing: copy `reference-app/.env.example` and paste the API key from `.demo-credentials`.                            |
| Port already in use                              | Stop the other process, or change the port in the matching `dev` script.                                                                            |
| Start from scratch                               | `pnpm db:reset`, then `./scripts/setup-local.sh` (delete `.demo-credentials` first).                                                                |
