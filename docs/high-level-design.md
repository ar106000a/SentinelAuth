# SentinelAuth: High-Level Design

_State of the system as of 16 December 2026: platform on `main`, `@sentinelauth/sdk` and `@sentinelauth/react` 0.2.0 on npm, risk model `xgboost-v2`._

This document explains how SentinelAuth fits together: the parts, how they talk, what happens on a login, where data lives and what is still missing. It is a map, not a reference. For details, follow the links in [Further reading](#13-further-reading).

---

## 1. What SentinelAuth is

SentinelAuth is a multi-tenant authentication service with adaptive, risk-based MFA.

- A **tenant** is a company that signs up in the dashboard and gets an API key.
- The tenant's **end users** register and sign in through SentinelAuth's SDK components embedded in the tenant's app.
- On every sign-in, SentinelAuth collects signals (device, location, time of day, attempt velocity, recent failures, dormancy), asks an **AI risk engine** for a score, and decides whether to let the user in or challenge them with MFA.
- Every security event goes into a per-tenant **audit log** that the tenant can filter and analyse in the dashboard.

The goal: strong protection without making every user type a code on every login. Only unusual sign-ins get challenged.

---

## 2. System context

```mermaid
flowchart LR
  subgraph Browsers
    EU["End user in a tenant's app<br/>(@sentinelauth/react or SDK components)"]
    ADM["Tenant admin<br/>(Dashboard)"]
  end

  subgraph SentinelAuth
    API["Core API<br/>Hono · TypeScript · :3000"]
    AI["AI risk engine<br/>FastAPI · XGBoost · :8000"]
    DASH["Dashboard<br/>Next.js · :3001"]
    PG[("PostgreSQL 15<br/>row-level security")]
    RD[("Redis 7<br/>rate limits, threat signals")]
  end

  TB["Tenant backend<br/>(verifies access tokens)"]
  HIBP["Have I Been Pwned<br/>range API"]
  MAIL["Gmail API or Amazon SES<br/>(OTP emails)"]

  EU -- "HTTPS JSON + API key" --> API
  ADM --> DASH -- "HTTPS + dashboard_session cookie" --> API
  API -- "POST /infer" --> AI
  API --> PG
  API --> RD
  API --> HIBP
  API --> MAIL
  EU -- "Bearer access token" --> TB
```

The tenant's own backend never calls SentinelAuth to check a user. It verifies the RS256 access token locally with the tenant's public key, fetched from its JWKS URL or copied from the dashboard.

---

## 3. Components

| Component                     | Path                                                     | Tech                                                   | Responsibility                                                                                                                                                                  |
| ----------------------------- | -------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core API                      | `api/`                                                   | Hono, TypeScript, Node 26, Drizzle ORM                 | Tenant onboarding, dashboard admin API, end-user auth (register, verify, login, MFA, refresh, logout, reset), threat detectors, audit logging, custom-domain checks             |
| AI risk engine                | `ai/`                                                    | Python, FastAPI, XGBoost                               | `POST /infer`: turns 12 login fields into 9 features and returns a risk score in [0, 1] with the model version                                                                  |
| Client SDK                    | `sdk/` (`@sentinelauth/sdk`)                             | TypeScript, Web Components (Shadow DOM), FingerprintJS | API client, session manager (silent restore, single-flight refresh, cross-tab sync), and themeable UI elements: login, register, password reset, OTP, MFA setup/disable, logout |
| Setup command                 | `packages/create-sentinelauth/` (`create-sentinelauth`)  | Node 20+, no dependencies                              | `npm create sentinelauth`: a new Next.js app, or package, settings, pages and `SENTINELAUTH.md` in an existing project. Its pages come from `dashboard/lib/quickstart-files.ts` |
| React bindings                | `packages/react/` (`@sentinelauth/react`)                | React 18/19, SSR-safe                                  | `SentinelAuthProvider`, `useAuth`, `SignedIn` / `SignedOut` / `RequireAuth`, and React wrappers for every component                                                             |
| Shared types                  | `packages/types/`                                        | TypeScript                                             | Internal request/response types, bundled into the SDK since 0.2.0 (not published)                                                                                               |
| Backend SDK                   | `packages/node/` (`@sentinelauth/node`)                  | Node 20+, `jose`                                       | Access token checks with middleware for Express, Fastify and Hono; users API, risk checks, webhook signatures                                                                   |
| Backend SDKs, other languages | `packages/python/`, `packages/dotnet/`, `packages/java/` | Python 3.10+, .NET 10, Java 17+ / Spring Boot 4        | The same as the Node package, held against `api/openapi.json` by their tests                                                                                                    |
| Documentation                 | `docs-site/`                                             | Astro Starlight, static files                          | docs.sentinelauth.org; its API reference is made from `api/openapi.json`                                                                                                        |
| Dashboard                     | `dashboard/`                                             | Next.js 16                                             | Tenant admin portal: overview analytics, users, audit logs, API keys, settings (risk threshold, fail-open, allowed origins, transport, custom domain)                           |
| Reference app                 | `reference-app/`                                         | Next.js 16                                             | "Ledgerline", a complete themed demo tenant app                                                                                                                                 |
| Sample app                    | `sample-app/`                                            | Next.js 16                                             | Minimal integration test bed                                                                                                                                                    |
| Deployment                    | `docker-compose.yml`, `deploy/`                          | Docker Compose, Caddy                                  | Local stack; single-host production stack with automatic HTTPS                                                                                                                  |

---

## 4. Request pipeline (Core API)

Every request passes the same middleware chain in `api/src/index.ts`:

```mermaid
flowchart LR
  A[logger] --> B[CORS] --> C[errorHandler] --> D[requestId] --> E[pre-auth rate limit<br/>per IP]
  E --> F{route group}
  F -- "/api/*" --> G[tenantContext<br/>API key → tenant] --> H[transportContext<br/>body or cookie] --> I[tenantOriginGuard<br/>allowed origins] --> J[tenant rate limit] --> R1[auth routes]
  F -- "/dashboard/*" --> K[dashboardAuth<br/>session cookie] --> R2[dashboard routes]
  F -- "/tenants/*" --> R3[tenant signup routes]
  F -- "/internal/*" --> L[X-Edge-Secret] --> R4[edge routes]
```

| Route group    | Who calls it                            | Examples                                                                                                                                                                                                                                                     |
| -------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/auth/*`  | End users, through the SDK              | `register`, `verify-email`, `login`, `mfa/verify`, `mfa/resend`, `refresh`, `logout`, `forgot-password`, `reset-password`, `mfa/setup`, `mfa/confirm`, `mfa/enable`, `mfa/recovery-codes`, `mfa/recover`, `mfa/disable`, `transport-confirm`, `cookie-clear` |
| `/api/risk/*`  | Customers' servers, with the secret key | `checks`, `checks/:id/outcome`, `failures`, `users/delete`                                                                                                                                                                                                   |
| `/tenants/*`   | New tenant admins                       | `register`, `verify-email`, `forgot-password`, `reset-password`                                                                                                                                                                                              |
| `/dashboard/*` | Dashboard                               | `login`, `mfa/*`, `security-link`, `me`, `settings`, `users`, `audit-logs`, `audit-logs/event-types`, `analytics/*` (overview, login volume, MFA rate, risk distribution), `keys/rotate`, `domain`, `domain/verify`, `risk-check/*`                          |
| `/internal/*`  | Edge proxy                              | `domain-allowed` (on-demand TLS check)                                                                                                                                                                                                                       |
| `/health`      | Monitoring                              | Postgres and Redis status                                                                                                                                                                                                                                    |

Code layout inside the API: **routes** parse and validate (Zod), **services** hold business logic with no HTTP context, **lib** holds Redis-backed detectors and helpers, **db** holds the schema, migrations and the tenant-scoped connection.

---

## 5. Key flows

### 5.1 Tenant onboarding

1. An admin registers at the dashboard (`/tenants/register`) and verifies their email with a one-time code.
2. SentinelAuth creates the tenant with an RSA-2048 key pair (private key encrypted at rest) and a secret API key (only its SHA-256 hash is stored).
3. The admin copies the API key and public key, adds their app's origin under **Settings → Allowed origins**, and installs `@sentinelauth/react`.

### 5.2 End-user sign-in with adaptive MFA

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (SDK)
  participant API as Core API
  participant R as Redis
  participant DB as PostgreSQL (RLS)
  participant AI as AI engine

  B->>B: collect device fingerprint
  B->>API: POST /api/auth/login (API key, email, password, fingerprint)
  API->>R: rate limits + credential-stuffing block check
  API->>DB: load user, verify Argon2id hash
  alt email not verified yet
    API->>DB: new sign-up code, risk_logs: login_failed (with reason)
    API-->>B: 403 EMAIL_NOT_VERIFIED (code emailed)
  else wrong password / unknown
    API->>R: record failed attempt (stuffing detector)
    API->>DB: risk_logs: login_failed (with reason)
    API-->>B: 401
  else password correct
    API->>API: GeoIP + travel speed since last login
    API->>DB: new device? (device_fingerprints)
    API->>R: velocity (distinct IPs), recent failures
    API->>AI: POST /infer (12 fields)
    AI-->>API: risk_score, model_version (or fallback score)
    API->>API: decideMfa(velocity flag, new device + wrong passwords, score, threshold, user enrolled)
    alt MFA required
      API->>DB: mfa_challenge (+ email code if no authenticator app)
      API->>DB: risk_logs: mfa_triggered (score, source, model, threshold)
      API-->>B: { mfaRequired, sessionChallenge }
      B->>API: POST /api/auth/mfa/verify (code)
      API->>DB: risk_logs: mfa_success + login_success (with the challenge's score)
    else allowed
      API->>DB: risk_logs: login_success (score, source, model, threshold)
    end
    API->>DB: create session + refresh-token family
    API-->>B: access token (15 min) + refresh token
  end
```

**MFA decision** (`decideMfa` in `api/src/services/auth.service.ts`), in order:

1. Velocity flag set (more than 3 distinct IPs in 5 minutes; flag lasts 24 h) → MFA.
2. New or unrecognized device, and 4 or more wrong passwords on the account in the last hour → MFA.
3. Risk score ≥ tenant threshold (default 0.7) → MFA.
4. User has enrolled an authenticator app → MFA.
5. Otherwise → signed in.

**Why rule 2 is fixed, not left to the model.** An attacker who guesses the password of an account in regular use, at its usual hour and from a usual place, scores about 0.54, under the default threshold. Retraining on more generated attacks of this kind raised it to 0.99, but also raised an owner mistyping on their own device from 0.14 to 0.87. The rule leaves every score alone, and still works with a threshold of 1.0 or while the engine is down.

- A missing fingerprint counts as an unrecognized device, for this rule only: leaving it out must not be a way around the rule.
- Only wrong passwords count, not sign-ins refused because the email is not confirmed yet.
- It applies to Google sign-ins too, like the rest of `decideMfa`.
- A device is told apart by its browser fingerprint. A private window keeps the same one, and two identical phones can share one, so those can pass as known.
- It looks back one hour. Someone who guesses the password and then waits longer than that is judged by the score alone.

**When a device becomes known.** Only when the sign-in is complete: at once if no code is needed, otherwise after the code is accepted. The device saved is the one from the sign-in the code was for (`challenge_id` in the `mfa_triggered` row), so asking for a code and trying again never makes a device known.

Users without an authenticator app get a 6-digit code by email instead, so a high score never locks anyone out.

### 5.3 Tokens and sessions

| Token         | Format                                                                                                 | Lifetime                                                 | Where it lives                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Access token  | RS256 JWT signed with the tenant's private key (`sub`, `tenantId`, `email`, `isVerified`, `sessionId`) | 15 minutes                                               | SDK memory only                                                                            |
| Refresh token | JWT, rotated on every use                                                                              | 7 days idle, 30 days absolute; in mobile apps 90 and 365 | Body transport: browser storage, namespaced per API key. Cookie transport: HttpOnly cookie |

**Rotation and reuse detection.** Each refresh consumes the presented token and issues a successor. If the same token is presented again within a 10-second grace window (two tabs racing, a lost response), the same successor is returned. Outside the window it is treated as theft: the whole session family is revoked and `refresh_token_reuse_detected` is logged. One exception, for sessions that began in a mobile app: if nobody has used the successor, the app never got the answer, so it gets a new token and the unused one is retired. Reuse of any older or retired token still ends the session. Tabs coordinate with `navigator.locks` and `BroadcastChannel` so normally only one refresh happens.

### 5.4 Per-tenant refresh transport and custom domains

Tenants choose how refresh tokens travel:

- **Body (default):** works from any origin, needs no DNS setup.
- **Cookie:** HttpOnly, `SameSite` cookie. Only allowed once the tenant has a verified custom auth domain (e.g. `auth.tenant.com`) so the cookie is first-party.

```mermaid
stateDiagram-v2
  [*] --> none
  none --> pending: tenant adds domain
  pending --> verified: DNS TXT + CNAME checks pass
  verified --> active: HTTPS health probe passes
  active --> degraded: 2 rechecks fail in a row
  degraded --> active: recheck passes
```

A background job rechecks domains every 6 hours. While a domain is `degraded`, the tenant falls back to body transport automatically. When a tenant switches transport, the SDK migrates the session silently (`/transport-confirm`, `/cookie-clear`), so users stay signed in. The edge proxy asks `/internal/domain-allowed` before issuing a certificate for a tenant domain.

---

## 6. Risk engine

| Item                             | Value                                                                                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service                          | FastAPI on :8000, `POST /infer`, `GET /health`                                                                                                                                                     |
| Inputs (12)                      | IP, user agent, fingerprint, login hour, hour-frequency score, latitude, longitude, travel speed (km/h), new device, velocity anomaly, recent failed attempts, days since last login               |
| Engineered features (9)          | `velocity_anomaly`, `geo_velocity_normalized`, `is_new_device`, `hour_familiarity`, `has_fingerprint`, `recent_failed_norm`, `dormancy_norm`, `geo_available`, `has_login_history` (by importance) |
| Model                            | XGBoost, depth 5, learning rate 0.08, stopped at round 179, monotonic constraints (a riskier value can never lower the score)                                                                      |
| Training data                    | 60,000 synthetic logins, 15 % attacks: five legitimate and four attack scenarios that deliberately overlap                                                                                         |
| Held-out results (threshold 0.5) | AUC 0.966, false-positive rate 1.48 %, false-negative rate 27.4 %                                                                                                                                  |
| Artefacts                        | `ai/model/sentinel.ubj` (model), `ai/model/metrics.json` (metrics, feature importance, scenario scores)                                                                                            |

**Failure behaviour.** If the engine is unreachable or slow, the API uses a fallback score: 0.5 when the tenant's `failOpen` is on (default), 1.0 when off. Fallback scores are logged with `score_source: "fallback"` so they are never mistaken for model scores. HIBP, GeoIP and fingerprinting also fail open, so a third-party outage never blocks a legitimate user.

**Audit fields.** Every scored event records the score, `score_source` (model or fallback), `model_version` and the `risk_threshold` in force at the time.

### Risk check API (beta)

For apps that keep their own login. Their server calls `POST /api/risk/checks` after a correct password and gets a score, the signals and how much history there is. It only reports.

- **History** is the app's own earlier checks with `learned = true` in `risk_checks`, read in one query. Nothing is copied to other tables, so deleting checks deletes what they taught. A check is learned when the sign-in completed with a score under 0.7 (or none), or when the user passed the app's own challenge. `account_takeover` unlearns that device.
- **No made-up scores.** Without a history or without the engine the score is `null`, never the fallback above.
- **Order:** history and Redis, release the connection, engine (1 second at most), then one transaction for the row and the month's count. No database connection waits for the engine.
- **Limits:** 50,000 checks per app and month; 20 a second with bursts of 400. Reported wrong passwords have a bucket of their own and exist only in Redis, for an hour.
- **Isolation:** every query on `risk_checks` goes through `withTenant()`, the dashboard's included. Only the daily purge doesn't.

---

## 7. Data model and tenant isolation

```mermaid
erDiagram
  tenants ||--o{ tenant_sessions : "admin sessions"
  tenants ||--o{ users : owns
  users ||--o{ sessions : "signs in"
  sessions ||--o{ refresh_token_history : rotates
  users ||--o{ otp_tokens : "codes and challenges"
  users ||--o{ device_fingerprints : "known devices"
  tenants ||--o{ risk_logs : "audit trail"
  users |o--o{ risk_logs : "nulled on erasure"
  tenants ||--o{ risk_checks : "sign-ins of its own login"
```

| Table                   | Holds                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tenants`               | Name, admin email, password hash, public key, encrypted private key, API-key hash, settings (risk threshold, fail-open, allowed origins, transport), custom-domain state |
| `tenant_sessions`       | Dashboard admin sessions (hashed)                                                                                                                                        |
| `users`                 | End users per tenant: password hash, verification, MFA secret (encrypted), last login IP and location, login-hour profile                                                |
| `sessions`              | End-user sessions, revocation flag, refresh idle and absolute expiry                                                                                                     |
| `refresh_token_history` | Refresh-token chain per session, with the encrypted successor for the grace window                                                                                       |
| `otp_tokens`            | Hashed one-time codes: email verification, password reset, MFA challenge, MFA email fallback; attempt counter                                                            |
| `recovery_codes`        | Recovery codes as keyed hashes, per user or (without a user) for the dashboard login                                                                                     |
| `mfa_enrollments`       | Changes to two-factor that are not confirmed yet; deleted when they are or after 30 minutes                                                                              |
| `device_fingerprints`   | Fingerprint hashes seen per user                                                                                                                                         |
| `risk_logs`             | Append-only audit log: event type, score, MFA flag, IP, user agent, location, feature JSON                                                                               |
| `risk_checks`           | Sign-ins scored through the risk check API: the customer's user ID, device hash, IP, location, score, signals, outcome. Rows with `learned` set are the user's history   |
| `site_visits`           | How often each page of our own website was opened, per UTC day; totals only                                                                                              |

**Audit event types:**

- Sign-in: `login_success`, `login_failed` (reason: unknown email, email not verified or wrong password), `logout`
- MFA: `mfa_triggered`, `mfa_success`, `mfa_failed`, `mfa_enabled`, `mfa_disabled`, `mfa_recovery_code_used`, `mfa_recovery_codes_renewed`, `mfa_phone_replacement_started`, `mfa_phone_replaced`, `mfa_reset`, `account_frozen`, `account_unfrozen`
- Account: `user_registered`, `email_verified`, `password_reset_requested`, `password_reset_completed`, `gdpr_user_deleted`
- Threats: `credential_stuffing_detected`, `impossible_travel_detected`, `velocity_anomaly_detected`, `refresh_token_reuse_detected`
- Tenant: `key_rotated`, `settings_updated`, `transport_changed`, `domain_changed`, `tenant_password_reset`, `tenant_suspended`, `tenant_resumed`, `tenant_closed`, `tenant_reopened`, `tenant_exported`, and the MFA events above with the prefix `tenant_` for the dashboard login

**Isolation:**

1. **Application:** every query filters by `tenant_id`.
2. **Database:** PostgreSQL row-level security on all tenant tables. End-user requests run as the non-superuser `app_user` inside `withTenant()`, which sets `app.current_tenant` for the transaction. An unset tenant returns zero rows (fail-closed). The API refuses to start if any tenant table lacks forced RLS.

Some paths use a second connection pool (`adminDb`) as the database owner, which bypasses RLS: API-key lookup, the dashboard's audit-log, analytics and user-management queries, key rotation, custom domains and a few counters. Those rely on the application filters alone. Moving them to a less privileged role is listed under known gaps.

**Owner page** (`/dashboard/owner/*`): only for the dashboard login named in `OWNER_EMAIL`, and only with two-factor on; for everyone else it answers 404. Every change takes a fresh code. A suspended or closed account (`tenants.suspended_at`, `closed_at`) is refused in `tenantContext`, at the start of Google sign-in and at the dashboard login. The daily retention job deletes closed accounts after 14 days, and accounts whose email was never confirmed 14 days after sign-up.

**GDPR erasure** deletes the user and nulls their identifiers in `risk_logs`, keeping the anonymised audit record.

---

## 8. Security controls

| Threat                           | Control                                                                                             |
| -------------------------------- | --------------------------------------------------------------------------------------------------- |
| Password theft from the database | Argon2id hashing; tokens, codes and API keys stored as SHA-256 hashes only                          |
| Breached passwords               | HIBP k-anonymity range check at registration and password reset                                     |
| Credential stuffing              | 20 failures per IP in 10 minutes → IP blocked for 30 minutes (an app's own server is exempt)        |
| Brute force / abuse              | Atomic multi-layer rate limits (per IP before auth, per tenant after); 5 attempts per one-time code |
| Mass fake sign-ups               | Sign-up limits per address and per app; optional bot check (Cloudflare Turnstile)                   |
| Account takeover from elsewhere  | Impossible-travel detection (> 900 km/h), new-device check, AI risk score, adaptive MFA             |
| Password guessed on one account  | New device after 4 or more wrong passwords in an hour always needs a code                           |
| Distributed attempts             | Velocity anomaly (> 3 distinct IPs in 5 min) forces MFA for 24 h                                    |
| Stolen refresh token             | Rotation with reuse detection and family revocation                                                 |
| Cross-tenant data access         | Per-tenant RSA keys, tenant-scoped queries, forced RLS                                              |
| Cross-site requests              | Per-tenant allowed origins; credentials only for verified first-party domains                       |
| IP spoofing via headers          | Client IP read right-to-left with a configured number of trusted proxy hops                         |
| Weak randomness                  | Cryptographic RNG for all codes and challenges                                                      |

---

## 9. Integrating SentinelAuth into an app

The full integration for a Next.js app is roughly ten small files:

1. `pnpm add @sentinelauth/react`
2. Set `NEXT_PUBLIC_SENTINEL_API_URL` and `NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY` (the tenant's `pk_…` key; the secret `sk_…` key stays on the tenant's server).
3. Wrap the app in `<SentinelAuthProvider>` (with optional `appearance` theming).
4. Add pages with `<SentinelAuthLoginFlow>`, `<SentinelAuthRegisterFlow>` and `<SentinelAuthPasswordResetFlow>`.
5. Protect pages with `<RequireAuth>`; switch UI with `<SignedIn>` / `<SignedOut>`; use `useAuth()` for the user and `getToken()`.
6. Optional: `<SentinelAuthMfaSetup>` on an account page.
7. On the backend, use our package for Node, Python, .NET or Java, or verify `Authorization: Bearer <token>` against the tenant's JWKS URL (`/tenants/<id>/.well-known/jwks.json`) or its PEM public key (RS256, issuer `sentinelauth`). Client-side guards are UX only.

Ledgerline (`reference-app/`) is the full worked example.

An app that keeps its own login calls only the risk check API. All guides are in `docs-site/`.

---

## 10. Deployment, CI and release

**Local:** `scripts/setup-local.sh`, or `docker compose up -d postgres redis` plus `pnpm dev`. The `app` profile builds every service as an image.

**Production (single host):** `deploy/docker-compose.prod.yml` runs Postgres, Redis, AI, API, dashboard, optional reference app, and Caddy for automatic HTTPS on `api.`, `dashboard.` and `demo.` subdomains of one domain, with the public website on the domain itself. The planned target is one AWS EC2 instance (about $40–70 a month).

**CI** (`.github/workflows/ci.yml`) runs on every pull request and on pushes to `main` and `staging`. Four required jobs: lint and formatting, API typecheck and tests, SDK/React/apps typecheck, tests and builds, and AI train-then-test. More than 1,200 tests in total.

**Branches:** topic branches are squash-merged into `staging`; `staging` is merged into protected `main`.

**Release:** SDK and React are versioned together (`sdk-vX.Y.Z`, `react-vX.Y.Z` tags), published with `pnpm publish`, SDK first. See `CHANGELOG.md` and `docs/releases/`.

---

## 11. Quality attributes: where things stand

| Attribute      | Status                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Login latency  | p95 179 ms locally, mostly Argon2id. The 100 ms target is not met yet; not yet load tested on the target host                              |
| Availability   | Single host, no failover yet. Risk scoring fails open so an AI outage does not block sign-ins                                              |
| Security       | Controls in section 8 implemented and tested; no external pen test yet                                                                     |
| Privacy        | Data minimisation, GDPR erasure, per-tenant isolation                                                                                      |
| Explainability | Score, source, model version, threshold and contributing signals logged per event and filterable in the dashboard                          |
| Model quality  | Good ranking (AUC 0.966) but trained only on synthetic data; 27 % of synthetic attacks pass the 0.5 threshold and rely on the other layers |

---

## 12. Known gaps and next steps

- **Publishable/secret key split.** The single API key is used in the browser today. Splitting it into a public client key and a server-only secret is the top priority.
- **Sign-in methods:** social login, passkeys/WebAuthn, magic links.
- **Developer surface:** server SDK (token verification helper, Next.js middleware), webhooks, backend admin API.
- **B2B:** organisations, roles, invitations, enterprise SSO.
- **End-user features:** profile management, active-session list with "sign out everywhere".
- **Edge proxy for custom domains:** the API side (`/internal/domain-allowed`) exists; the on-demand-TLS edge is not part of the shipped deploy yet.
- **Operations:** deploy to AWS, load testing, backups, monitoring, status page.
- **Model:** retrain on real opt-in login data; tune the threshold per tenant.
- **Database roles:** run the `adminDb` paths as a dedicated role with `BYPASSRLS` instead of the superuser owner, so the running API holds no superuser credentials.

---

## 13. Further reading

| Topic                            | Document                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------ |
| API internals and endpoints      | `api/API_IMPLEMENTATION_DETAILS.md`                                            |
| Risk engine internals            | `ai/AI_IMPLEMENTATION_DETAILS.md`                                              |
| Dashboard internals              | `dashboard/DASHBOARD_IMPLEMENTATION_DETAILS.md`                                |
| Refresh-token transport design   | `P0-6-refresh-token-transport-plan.md`, `docs/history/tenant-transport-log.md` |
| Production deployment            | `deploy/README.md`                                                             |
| Contributing and security policy | `CONTRIBUTING.md`, `SECURITY.md`                                               |
| Release notes                    | `CHANGELOG.md`, `docs/releases/`                                               |
| Full project report              | `docs/final-documentation.docx`                                                |
