# Deploying SentinelAuth

Host-agnostic: any Linux machine with Docker 25 or newer and a public IP (a
VPS, an EC2 / Compute Engine / Azure VM, a home server). Caddy provides HTTPS
with automatic Let's Encrypt certificates.

## What runs

| Service                                    | Image                                       | Public                         |
| ------------------------------------------ | ------------------------------------------- | ------------------------------ |
| caddy                                      | `caddy:2-alpine`                            | 80, 443                        |
| api                                        | root `Dockerfile`, target `api`             | via `https://API_DOMAIN`       |
| dashboard                                  | root `Dockerfile`, target `dashboard`       | via `https://DASHBOARD_DOMAIN` |
| reference-app (optional, `--profile demo`) | root `Dockerfile`, target `reference-app`   | via `https://DEMO_DOMAIN`      |
| docs                                       | root `Dockerfile`, target `docs`            | via `https://DOCS_DOMAIN`      |
| ai                                         | `ai/Dockerfile` (trains the model at build) | internal                       |
| postgres, redis                            | official images, persistent volumes         | internal                       |

The API container runs `db:setup` on every start (migrations, application
role, row-level security; all idempotent), then serves.

## Steps

1. **DNS.** Point A/AAAA records for `API_DOMAIN`, `DASHBOARD_DOMAIN` (and
   `DEMO_DOMAIN` if used) at the server. The dashboard calls the API through
   its own origin (`/_api`), so its session cookie stays on the dashboard host;
   leave `COOKIE_DOMAIN` empty. To show the website (home, pricing, legal
   pages) on the bare domain, point `example.com` and `www.example.com` at
   the server too and list them in `SITE_DOMAINS`, the main one first. Signing in
   stays on `DASHBOARD_DOMAIN`. For the documentation, point `docs.example.com`
   at the server and set `DOCS_DOMAIN`. Without it, the website links to
   docs.sentinelauth.org.
2. **Configure.**

   ```bash
   cp deploy/.env.example deploy/.env
   ```

   Fill in every value. Secrets: `openssl rand -hex 32` (64 hex) for the two
   encryption keys, `openssl rand -hex 64` for `JWT_REFRESH_SECRET` and
   `COOKIE_SECRET`, and strong database passwords. Production never prints
   codes to the log, so configure one email transport:
   - `EMAIL_TRANSPORT=gmail` (default): the four `GMAIL_*` values.
   - `EMAIL_TRANSPORT=ses`: `EMAIL_FROM` and `AWS_REGION`, a verified SES
     domain identity (DKIM and DMARC records), and `ses:SendEmail` on the
     instance role. On EC2 set the metadata hop limit to 2 so containers can
     use the role.

   Leave `EDGE_CNAME_TARGET` (defaults to `API_DOMAIN`) and
   `EDGE_SHARED_SECRET` (disables `/internal/domain-allowed`) empty until you
   run an edge proxy for custom domains. `POSTGRES_PASSWORD` is only applied
   when the database volume is first created.

3. **Start.**
   ```bash
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build
   ```
   Check `https://API_DOMAIN/health`.
4. **Create your tenant** on `https://DASHBOARD_DOMAIN` (sign up, verify the
   emailed code). Copy the API key and public key.
5. **Allow your app's origin.** Dashboard → Settings → Allowed origins: add
   every origin that calls the API (e.g. `https://app.example.com`). In
   production an empty list blocks all browser origins.
6. **Optional demo app.** Put the demo tenant's publishable key (`pk_…`,
   Dashboard → API keys) in `REFERENCE_APP_PUBLISHABLE_KEY`, then
   ```bash
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env --profile demo up -d --build
   ```
   Add `https://DEMO_DOMAIN` to the tenant's allowed origins.
7. **Optional: Sign in with Google.** Each tenant can add its own Google OAuth
   client in Dashboard → Settings. To also offer a shared client (the Google
   screen then says "SentinelAuth"), create one in Google Cloud Console:
   - an OAuth consent screen (External; scopes `openid`, `email`, `profile`;
     links to your privacy policy and terms), published to production;
   - a "Web application" client with the authorized redirect URI
     `https://API_DOMAIN/oauth/google/callback`.

   Put its ID and secret in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in
   `deploy/.env` and restart the API.

8. **Recommended: bot check on sign-ups.** Every sign-up sends an email, so
   scripts creating accounts can get your email sending stopped. In a free
   Cloudflare account, open Turnstile and add a widget with `DASHBOARD_DOMAIN`
   as its hostname (your DNS can stay where it is). Put its keys in
   `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` in `deploy/.env` and restart
   the API. This covers sign-ups to the dashboard. Each tenant turns the check
   on for its own app, with its own keys, in Dashboard → Settings.

## Operations

- **Update:** `git pull`, then the commands below (with `--profile demo` if you
  run the demo). `pull` and `--pull` also fetch security fixes for Postgres,
  Redis, Caddy, Node and Python, which `up -d --build` alone never does. The
  site is away while `up -d` replaces the containers, usually for less than a
  minute. The last command is for a changed `Caddyfile`, which `up -d` doesn't
  notice.

  ```bash
  docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env pull --ignore-buildable
  ```

  ```bash
  docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env build --pull
  ```

  ```bash
  docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d
  ```

  ```bash
  docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env restart caddy
  ```

- **A customer can't sign in to the dashboard:** they lost their phone and recovery
  codes, or pressed "This wasn't me", which freezes the account. First make sure
  that you are talking to the owner. `request` emails them a link that stops it,
  `finish` works 72 hours later, `unfreeze` at once. After either they choose a
  new password with "Forgot password?".

  ```bash
  docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env exec api node dist/scripts/customer-2fa.js show admin@example.com
  ```

- **Disk space:** an update can add 4 GB. Once the new version works, remove what
  the old one left behind:

  ```bash
  docker image prune -f && docker builder prune -f --filter until=24h
  ```

- **Logs:** `docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env logs -f api`
- **Owner page:** set `OWNER_EMAIL` in `deploy/.env` to the admin email of your own
  dashboard account, run `up -d`, and turn on two-factor in Settings. The menu then
  shows Owner: all customers, website visits, and suspending, closing and exporting
  accounts, each with a code from your authenticator app. A closed account is
  deleted after 14 days, and so are accounts whose email was never confirmed.

- **Backups:** keep them on another machine, and a copy of `deploy/.env` as well:
  without its `MASTER_ENCRYPTION_KEY` a backup is worthless. Redis needs none, it
  only holds counters and codes that expire within minutes.

  ```bash
  docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env exec -T postgres pg_dump -U sentinel -d sentinelauth -Fc > backup.dump
  ```

- **Restore:** on a new server, do steps 2 and 3 above with the old
  `deploy/.env`, then put the backup in place of the empty database. The API
  adds what a backup from an older version is missing when it starts.

  ```bash
  dc() { docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env "$@"; }
  dc stop api
  dc exec -T postgres dropdb -U sentinel --force sentinelauth
  dc exec -T postgres createdb -U sentinel sentinelauth
  dc exec -T postgres pg_restore -U sentinel -d sentinelauth -1 < backup.dump
  dc start api
  ```

- **Restore test:** a backup counts once it was restored. If yours go to
  `s3://<bucket>/postgres/`, this takes the newest one, restores it into a
  temporary container and compares it with the live database, which it only reads:

  ```bash
  sudo deploy/restore-test.sh <bucket>
  ```

- **Retrain the model:** rebuild the `ai` image (`up -d --build ai`).
- **Custom auth domains (cookie transport):** set `EDGE_SHARED_SECRET`
  (`openssl rand -hex 32`) and restart `api` and `caddy`. Tenants CNAME their
  auth host to `EDGE_CNAME_TARGET` (defaults to `API_DOMAIN`), add the TXT
  record the dashboard shows, and press Verify. Caddy issues a certificate for
  a custom domain on its first HTTPS request, only after
  `/internal/domain-allowed` confirms the domain is verified; the first Verify
  marks it `verified`, a second one (once the certificate exists) `active`.
  The tenant's app must run on the same registrable domain (e.g. `app.` next
  to `auth.`), and its origin must be in the tenant's allowed origins. With
  the secret empty no custom domain gets a certificate; body transport, the
  default, needs none of this.

## Amazon SES: bounces and complaints

AWS requires a process for these before you send at volume. SES does most of
it; no webhook is needed. Run these where your own AWS credentials are (for
example CloudShell), in the SES region, not with the server's role:

1. Stop mail to addresses that bounced or complained. New accounts have this
   on; this makes sure:
   ```bash
   aws sesv2 put-account-suppression-attributes --suppressed-reasons BOUNCE COMPLAINT
   ```
2. Get told before AWS steps in. AWS reviews accounts at a 5% bounce rate or a
   0.1% complaint rate, so alarm below that. `TOPIC_ARN` is an SNS topic that
   emails you:
   ```bash
   aws cloudwatch put-metric-alarm --alarm-name ses-bounce-rate --namespace AWS/SES --metric-name Reputation.BounceRate --statistic Average --period 3600 --evaluation-periods 1 --threshold 0.03 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions TOPIC_ARN
   ```
   ```bash
   aws cloudwatch put-metric-alarm --alarm-name ses-complaint-rate --namespace AWS/SES --metric-name Reputation.ComplaintRate --statistic Average --period 3600 --evaluation-periods 1 --threshold 0.0008 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching --alarm-actions TOPIC_ARN
   ```
3. A user who says codes never arrive may be on the list. Check, then remove
   them once the address works:
   ```bash
   aws sesv2 get-suppressed-destination --email-address user@example.com
   ```
   ```bash
   aws sesv2 delete-suppressed-destination --email-address user@example.com
   ```

## Payments (Paddle)

Do this first in a [sandbox](https://sandbox-vendors.paddle.com) account, then
again in the live one, which needs Paddle's approval of you and your domain.

1. **Product and price:** Pro, US$25, monthly. The price ID (`pri_…`) is
   `PADDLE_PRO_PRICE_ID`.
2. **Founding discount:** 50% off, recurring, for 12 billing periods, limited to
   that product, not offered as a code at checkout. Its ID (`dsc_…`) is
   `PADDLE_FOUNDING_DISCOUNT_ID`.
3. **Extra emails:** a second product with a one-time price of US$0.50 for 1,000
   emails, quantity 1 to 1000. Keep it a separate product: the founding discount
   is limited to Pro and must not apply to it. The price ID is
   `PADDLE_EXTRA_EMAILS_PRICE_ID`.
4. **Default payment link:** `https://DASHBOARD_DOMAIN/pay`.
5. **Client-side token** (`PADDLE_CLIENT_TOKEN`) and an **API key**
   (`PADDLE_API_KEY`) that may write transactions, subscriptions (for extra
   emails) and customer portal sessions.
   API keys expire (90 days by default, one year at most): note the date.
6. **Notification destination:** `https://API_DOMAIN/webhooks/paddle`, all
   `subscription.*` events. Its secret is `PADDLE_WEBHOOK_SECRET`.

Prices live in Paddle and in `dashboard/lib/pricing.ts` (extra emails also in
`api/src/config/plans.ts`); change them together.

Extra emails of a finished month are added to the subscription's next bill in
the last day before it renews, because Paddle drops waiting charges when a
subscription is cancelled. After a cancellation they are charged at once. In the
API log, `extra_emails_charge_refused` is tried again an hour later;
`extra_emails_charge_unknown` means Paddle's answer was lost. Look the
subscription up in Paddle and add the charge by hand if it is missing.

## Ending the beta

Until `BETA_ENDS_AT` is set, usage is counted but nothing is limited or sold.

1. Finish the Paddle setup above, or plan to upgrade tenants by hand.
2. Check that email works, and that the Terms, the Refund Policy and the Contact
   page say what you want.
3. Set `BETA_ENDS_AT=YYYY-MM-DD` in `deploy/.env`, at least 30 days ahead, and
   restart the API. **Within minutes every verified tenant is emailed their
   date. That can't be unsent.**
4. On that date limits, Pro-only features and the upgrade button turn on by
   themselves. A tenant always gets 30 days from its email, even if the date is
   sooner. The pricing and About pages follow within a minute or two.

Moving the date later emails tenants again. Emptying it puts everything back to
the free beta. Tenants that sign up after the end start with limits on.

**Plans by hand** (`pro`, `free`, `founding-on`, `founding-off` or `show`; for a
Custom plan `custom <email> <users> <emails>` with the agreed monthly limits):

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env exec api node dist/scripts/plan.js show admin@example.com
```

## Notes

- `NEXT_PUBLIC_*` values are compiled into the Next.js bundles, so changing a
  domain means rebuilding `dashboard` and `reference-app`.
- `TRUSTED_PROXY_HOPS=1` is set because Caddy is the only proxy. If you add
  another proxy or load balancer in front, increase it, or client IPs (used
  for rate limits and risk scoring) will be wrong.
- Postgres, Redis and the AI engine publish no ports. Keep it that way.
