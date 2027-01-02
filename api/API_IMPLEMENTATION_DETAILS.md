# SentinelAuth API Implementation Specification & Architecture Reference

This document provides a comprehensive, low-level technical specification of the `@sentinelauth/api` package. It details every architectural component, database schema, cryptographic scheme, middleware sequence, service method, authentication protocol, and risk assessment pipeline.

---

## Table of Contents

1. [Technology Stack & System Dependencies](#1-technology-stack--system-dependencies)
2. [Environment Configuration & Validation (`src/config/env.ts`)](#2-environment-configuration--validation)
3. [Database Architecture & Multi-Tenancy Strategy](#3-database-architecture--multi-tenancy-strategy)
   - [Database Connection Pools (`src/db/index.ts`)](#database-connection-pools)
   - [Row-Level Security (RLS) & `withTenant` Helper (`src/db/with-tenant.ts`)](#row-level-security-rls--withtenant-helper)
   - [Entity Schemas (`src/db/schema/`)](#entity-schemas)
4. [Cryptographic Architecture (`src/utils/crypto.ts` & `src/utils/jwt.ts`)](#4-cryptographic-architecture)
   - [Password Hashing (Argon2id)](#password-hashing-argon2id)
   - [RSA Keypair Generation & Master Key Encryption (AES-256-OCB)](#rsa-keypair-generation--master-key-encryption-aes-256-ocb)
   - [JWT Sign & Verification (RS256 & HS256)](#jwt-sign--verification-rs256--hs256)
   - [Have I Been Pwned (HIBP) Password Integration](#have-i-been-pwned-hibp-password-integration)
5. [Risk Analysis, Anomaly Detection & MFA Engine](#5-risk-analysis-anomaly-detection--mfa-engine)
   - [Feature Vector Assembly](#feature-vector-assembly)
   - [AI Risk Engine Interface & Fail-Open Strategy](#ai-risk-engine-interface--fail-open-strategy)
   - [Geo Velocity & Impossible Travel Detection](#geo-velocity--impossible-travel-detection)
   - [Velocity Anomaly & Multi-IP Flagging](#velocity-anomaly--multi-ip-flagging)
   - [Device Fingerprinting](#device-fingerprinting)
   - [Credential Stuffing Guard](#credential-stuffing-guard)
6. [Rate Limiting & Redis Token Bucket (`src/lib/rate-limiter.ts`)](#6-rate-limiting--redis-token-bucket)
7. [HTTP Application Setup & Middleware Pipeline (`src/index.ts`)](#7-http-application-setup--middleware-pipeline)
   - [Middleware Sequence](#middleware-sequence)
   - [Middleware Implementations (`src/middleware/`)](#middleware-implementations)
8. [API Route Specifications & Request/Response Flows](#8-api-route-specifications--requestresponse-flows)
   - [Health Route (`/health`)](#health-route)
   - [Tenant Management Routes (`/tenants`)](#tenant-management-routes)
   - [Dashboard Routes (`/dashboard`)](#dashboard-routes)
   - [End-User Authentication Routes (`/api/auth`)](#end-user-authentication-routes)
9. [Error Handling Architecture (`src/utils/error.ts` & `response.ts`)](#9-error-handling-architecture)
10. [Data Types & Shared Contracts (`@sentinelauth/types`)](#10-data-types--shared-contracts)
11. [Refresh Token Transport: Per-Tenant Cookie and Body Modes](#11-refresh-token-transport-per-tenant-cookie-and-body-modes)

---

## 1. Technology Stack & System Dependencies

- **HTTP Framework**: [Hono](https://hono.dev/) `v4.12.16` running on Node.js via `@hono/node-server` `v2.0.1`.
- **Database & ORM**: PostgreSQL `pg` `v8.20.0` managed via [Drizzle ORM](https://orm.drizzle.team/) `v0.45.2` and `drizzle-kit` `v0.31.10`.
- **Cache & State Store**: Redis via `ioredis` `v5.10.1`. Used for token-bucket rate limiting, sliding window credential stuffing counters, and multi-IP velocity anomaly tracking.
- **Cryptographic Libraries**:
  - `argon2` `v0.44.0` for password hashing (Argon2id algorithm).
  - Native Node.js `crypto` module for RSA-2048 key pairs, AES-256-OCB encryption/decryption, SHA-256/SHA-1 hashing, and cryptographically secure random values.
  - `jsonwebtoken` `v9.0.3` for signing and verifying RS256 Access Tokens and HS256 Refresh Tokens.
  - `otplib` `v13.4.1` for TOTP (Time-based One-Time Password) secret generation and verification.
  - `qrcode` `v1.5.4` for generating base64 QR Code Data URIs for TOTP setup.
- **Validation**: `zod` `v4.4.1` for schema validation across environment variables, route bodies, query strings, and JWT payloads.
- **Email Delivery**: Google APIs client (`googleapis` `v171.4.0`) via Gmail API v1 with OAuth2 refresh token workflow.
- **Geolocation**: `geoip-lite` `v2.0.3` for resolving client IPv4/IPv6 addresses into latitude, longitude, city, and country.
- **HTTP Client**: `axios` `v1.16.1` for external API communication (HIBP and AI Risk Engine).

---

## 2. Environment Configuration & Validation (`src/config/env.ts`)

Environment variables are loaded from the workspace root `.env` using `dotenv`. Strict runtime validation is enforced at process start using Zod. If validation fails, process execution halts immediately (`process.exit(1)`).

### Schema Specification:

| Variable                 | Type / Format                               | Default Value                       | Description                                                                                                  |
| :----------------------- | :------------------------------------------ | :---------------------------------- | :----------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`           | `z.url()`                                   | _Required_                          | PostgreSQL connection string for superuser/admin pool (bypasses RLS).                                        |
| `DATABASE_APP_URL`       | `z.url()`                                   | _Required_                          | PostgreSQL connection string for application pool (enforces RLS).                                            |
| `REDIS_URL`              | `z.url()`                                   | _Required_                          | Connection string for Redis instance.                                                                        |
| `PORT`                   | `number`                                    | `3000`                              | HTTP listening port for Hono server.                                                                         |
| `NODE_ENV`               | `enum("development", "test", "production")` | `"development"`                     | Runtime execution environment.                                                                               |
| `JWT_ACCESS_EXPIRY`      | `string`                                    | `"15m"`                             | Expiry duration for RS256 user access JWTs.                                                                  |
| `JWT_REFRESH_EXPIRY`     | `string`                                    | `"7d"`                              | Expiry duration for HS256 refresh tokens.                                                                    |
| `MFA_OTP_EXPIRY_MINUTES` | `number`                                    | `10`                                | Expiry duration for email OTP tokens.                                                                        |
| `ARGON2_MEMORY_COST`     | `number`                                    | `65536` (64 MB)                     | Argon2id memory cost parameter.                                                                              |
| `ARGON2_TIME_COST`       | `number`                                    | `3`                                 | Argon2id iterations time cost parameter.                                                                     |
| `HIBP_TIMEOUT_MS`        | `number`                                    | `5000`                              | Axios timeout for Have I Been Pwned API calls.                                                               |
| `GMAIL_CLIENT_ID`        | `string`                                    | `undefined` (Optional)              | OAuth2 Client ID for Gmail API.                                                                              |
| `GMAIL_CLIENT_SECRET`    | `string`                                    | `undefined` (Optional)              | OAuth2 Client Secret for Gmail API.                                                                          |
| `GMAIL_REFRESH_TOKEN`    | `string`                                    | `undefined` (Optional)              | OAuth2 Refresh Token for Gmail API.                                                                          |
| `GMAIL_SENDER`           | `email`                                     | `undefined` (Optional)              | Sender email address for outgoing emails.                                                                    |
| `MASTER_ENCRYPTION_KEY`  | `string` (min 64 hex chars)                 | Hex string (or `0` \* 64 in `test`) | 32-byte hex key used for AES-256-OCB master encryption of tenant RSA private keys and user MFA TOTP secrets. |
| `JWT_ISSUER`             | `string`                                    | `"sentinelauth"`                    | JWT `iss` claim issuer identifier.                                                                           |
| `JWT_REFRESH_SECRET`     | `string` (min 64 chars)                     | _Required_                          | HMAC secret used to sign HS256 refresh tokens.                                                               |
| `COOKIE_SECRET`          | `string` (min 64 chars)                     | _Required_                          | Secret key for signed cookie verification.                                                                   |
| `COOKIE_DOMAIN`          | `string`                                    | `"localhost"`                       | Cookie domain scope.                                                                                         |
| `AI_ENGINE_URL`          | `z.url()`                                   | `"http://localhost:8000"`           | Base URL of external Python AI Risk Inference microservice.                                                  |
| `AI_ENGINE_TIMEOUT_MS`   | `number`                                    | `5000`                              | Axios timeout for AI risk inference request.                                                                 |

---

## 3. Database Architecture & Multi-Tenancy Strategy

### Database Connection Pools (`src/db/index.ts`)

SentinelAuth employs two distinct PostgreSQL connection pools:

1. **`adminPool` / `adminDb`**:
   - Connection: Uses `DATABASE_URL` (DB superuser credentials).
   - Max Connections: `5`.
   - Purpose: Reserved for database migrations, tenant registration, background administrative operations, and cross-tenant auditing (e.g., system risk logs). Bypasses PostgreSQL Row-Level Security (RLS).
2. **`pool` / `db`**:
   - Connection: Uses `DATABASE_APP_URL` (Restricted app user credentials).
   - Max Connections: `20`.
   - Purpose: Used for all tenant-scoped API request operations. Strict RLS policy enforcement.

When Postgres restarts or the network fails, open connections break. The request holding one fails with its next query; an unused one is logged and replaced on the next query. Both need a listener for the connection's `error` event, because Node.js ends the process when nobody listens for one.

### Row-Level Security (RLS) & `withTenant` Helper (`src/db/with-tenant.ts`)

Multi-tenancy isolation is enforced at the database layer via PostgreSQL RLS policies that inspect the dynamic session variable `app.current_tenant`.

```typescript
export async function withTenant<T>(
  tenantId: string,
  callback: (client: PoolClient) => Promise<T>
): Promise<T>;
```

**Execution Lifecycle**:

1. Checks out a client connection from `pool`.
2. Issues `BEGIN` to start a PostgreSQL transaction.
3. Executes `SELECT set_config('app.current_tenant', $1, true)` with `tenantId`. The `true` parameter sets `is_local = true`, scoping the configuration variable strictly to the duration of the current transaction. This prevents session context bleeding when the connection returns to the connection pool.
4. Executes the callback function using a tenant-scoped Drizzle instance: `drizzle(client, { schema })`.
5. On success: Issues `COMMIT`.
6. On failure: Issues `ROLLBACK` and re-throws the error.
7. `finally`: Releases the client connection back to `pool`.

### Entity Schemas (`src/db/schema/`)

#### 1. `tenants` (`src/db/schema/tenants.ts`)

Stores tenant (organization/application owner) accounts.

- `id` (`uuid`, Primary Key, `defaultRandom()`)
- `name` (`text`, Not Null)
- `adminEmail` (`text`, Not Null, Unique)
- `passwordHash` (`text`, Not Null) — Argon2id hash.
- `publicKey` (`text`, Not Null) — RSA 2048-bit Public Key in PEM format.
- `secretKeyHash` (`text`, Not Null) — SHA-256 hash of the tenant's secret key (`sk_…`; keys issued before the split have no prefix).
- `publishableKey` (`text`, Not Null, Unique) — the browser key (`pk_…`), stored as is (public by design).
- `previousSecretKeyHash`, `previousSecretKeyExpiresAt`, `previousPublishableKey`, `previousPublishableKeyExpiresAt` — the key replaced by the last roll, accepted until its expiry (24 hours).
- `legacyKeysUntil` (`timestamp`) — until when a secret key is still accepted from browsers (tenants created before the split: 30 days after migration 0012). Null: never.
- `legacyBrowserUseAt` (`timestamp`) — last time a secret key arrived from a browser (updated at most hourly); drives the dashboard warning.
- `googleEnabled` (`boolean`, Not Null, default `false`) — Sign in with Google on/off for the tenant's end users.
- `googleClientId`, `googleClientSecretEncrypted` (`text`) — the tenant's own Google OAuth client (secret AES-256-OCB encrypted with `MASTER_ENCRYPTION_KEY`). Null: the shared client from `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, if the deployment has one.
- `botCheckEnabled` (`boolean`, Not Null, default `false`) — bot check on the app's sign-ups.
- `turnstileSiteKey`, `turnstileSecretEncrypted` (`text`) — the tenant's own Cloudflare Turnstile keys (secret encrypted like the Google one).
- `settings` (`jsonb`, Not Null, default: `{ riskThreshold: 0.7, failOpen: true }`)
- `isVerified` (`boolean`, Not Null, default: `false`)
- `mfaEnabled`, `mfaSecret`, `frozenAt`, `mfaResetRequestedAt` — two-factor of the dashboard login, like in `users`.
- `privateKeyEncrypted` (`text`, Not Null, default: `"sample"`) — AES-256-OCB encrypted RSA Private Key.
- `createdAt` (`timestamp`, defaultNow())
- `updatedAt` (`timestamp`, defaultNow())

#### 2. `users` (`src/db/schema/users.ts`)

Stores end-user accounts created under specific tenants.

- `id` (`uuid`, Primary Key, `defaultRandom()`)
- `tenantId` (`uuid`, Foreign Key -> `tenants.id`, `ON DELETE CASCADE`)
- `email` (`text`, Not Null)
- `passwordHash` (`text`, Nullable) — Argon2id hash. Null for accounts created through Google sign-in; password reset sets one.
- `isVerified` (`boolean`, Not Null, default: `false`)
- `mfaEnabled` (`boolean`, Not Null, default: `false`)
- `mfaSecret` (`text`, Nullable) — AES-256-OCB encrypted 32-character Base32 TOTP secret.
- `frozenAt` (`timestamp`, Nullable) — set by "This wasn't me".
- `lastLoginAt` (`timestamp`, Nullable)
- `lastLoginIp` (`text`, Nullable)
- `lastLoginLat` (`text`, Nullable)
- `lastLoginLng` (`text`, Nullable)
- `loginHourProfile` (`jsonb`, Nullable) — 24-element integer array tracking historical login frequencies by UTC hour (0-23).
- `createdAt` (`timestamp`, defaultNow())
- `updatedAt` (`timestamp`, defaultNow())

#### 3. `sessions` (`src/db/schema/sessions.ts`)

Active user JWT sessions.

- `id` (`uuid`, Primary Key, `defaultRandom()`)
- `tenantId` (`uuid`, Foreign Key -> `tenants.id`, `ON DELETE CASCADE`)
- `userId` (`uuid`, Foreign Key -> `users.id`, `ON DELETE CASCADE`)
- `tokenHash` (`text`, Not Null, Unique) — SHA-256 hash of the issued Access JWT.
- `isRevoked` (`boolean`, Not Null, default: `false`)
- `expiresAt` (`timestamp`, Not Null)
- `createdAt` (`timestamp`, defaultNow())

#### 4. `tenant_sessions` (`src/db/schema/tenant-sessions.ts`)

Active dashboard admin sessions.

- `id` (`uuid`, Primary Key, `defaultRandom()`)
- `tenantId` (`uuid`, Foreign Key -> `tenants.id`, `ON DELETE CASCADE`)
- `tokenHash` (`text`, Not Null, Unique) — SHA-256 hash of the random 32-byte hex session token stored in cookie `dashboard_session`.
- `expiresAt` (`timestamp`, Not Null)
- `createdAt` (`timestamp`, defaultNow())

#### 5. `device_fingerprints` (`src/db/schema/device-fingerprints.ts`)

Registered user device fingerprints.

- `id` (`uuid`, Primary Key, `defaultRandom()`)
- `tenantId` (`uuid`, Foreign Key -> `tenants.id`, `ON DELETE CASCADE`)
- `userId` (`uuid`, Foreign Key -> `users.id`, `ON DELETE CASCADE`)
- `fingerprintHash` (`text`, Not Null)
- `firstSeenAt` (`timestamp`, defaultNow())
- `lastSeenAt` (`timestamp`, defaultNow())

#### 6. `otp_tokens` (`src/db/schema/otp-tokens.ts`)

One-time tokens for email verification, password resets, and MFA login challenges.

- `id` (`uuid`, Primary Key, `defaultRandom()`)
- `tenantId` (`uuid`, Foreign Key -> `tenants.id`, `ON DELETE CASCADE`)
- `userId` (`uuid`, Foreign Key -> `users.id`, Nullable, `ON DELETE CASCADE`)
- `tokenHash` (`text`, Not Null) — for a session challenge (32 random bytes) its SHA-256 hash. For an emailed code an HMAC-SHA256 (`hashOtp()`) with a key derived from `MASTER_ENCRYPTION_KEY`, because a plain hash of six digits can be undone by trying them all.
- `type` (`text`, Not Null) — Values: `"email_verification"`, `"password_reset"`, `"mfa_challenge"` (the session challenge), `"mfa_fallback"` (the emailed sign-in code, bound to its challenge), `"mfa_proof"` (emailed in place of a password), `"security_freeze"` and `"mfa_reset_cancel"` (links in emails).
- `expiresAt` (`timestamp`, Not Null)
- `usedAt` (`timestamp`, Nullable)
- `createdAt` (`timestamp`, defaultNow())

#### 7. `risk_logs` (`src/db/schema/risk-logs.ts`)

Security audit log and risk telemetry repository.

- `id` (`uuid`, Primary Key, `defaultRandom()`)
- `tenantId` (`uuid`, Foreign Key -> `tenants.id`, `ON DELETE CASCADE`)
- `userId` (`uuid`, Foreign Key -> `users.id`, Nullable, `ON DELETE SET NULL`) — Set to NULL when the user is deleted, together with the address, browser, fingerprint, location and `features`.
- `eventType` (`text`, Not Null)
- `riskScore` (`real`, Nullable)
- `mfaTriggered` (`boolean`, Not Null, default: `false`)
- `ipAddress` (`text`, Nullable)
- `userAgent` (`text`, Nullable)
- `fingerprint` (`text`, Nullable)
- `geoLat` (`text`, Nullable)
- `geoLng` (`text`, Nullable)
- `features` (`jsonb`, Nullable) — Stores complete feature vector (`Record<string, number>`).
- `createdAt` (`timestamp`, defaultNow())

#### 8. `user_identities` (`src/db/schema/user-identities.ts`)

External sign-in accounts linked to a user (Google today). Tenant-isolated by row-level security (migration 0013).

- `id` (`uuid`, Primary Key)
- `tenantId` (`uuid`, Foreign Key -> `tenants.id`, `ON DELETE CASCADE`)
- `userId` (`uuid`, Foreign Key -> `users.id`, `ON DELETE CASCADE`)
- `provider` (`text`) — `"google"`.
- `subject` (`text`) — the provider's stable account id (Google `sub`), never the email. Unique per (`tenantId`, `provider`, `subject`).
- `email` (`text`) — the provider's email at link time (informational).
- `createdAt`, `lastUsedAt` (`timestamp`)

---

## 4. Cryptographic Architecture

### Password Hashing (Argon2id)

Passwords for both tenant admins and end-users are hashed using Argon2id (`argon2.argon2id`):

```typescript
argon2.hash(password, {
  type: argon2.argon2id,
  memoryCost: env.ARGON2_MEMORY_COST, // Default 65536 KB (64MB)
  timeCost: env.ARGON2_TIME_COST, // Default 3 iterations
  parallelism: 1,
});
```

### RSA Keypair Generation & Master Key Encryption (AES-256-OCB)

During tenant verification or key rotation, a 2048-bit RSA key pair is generated with `crypto.generateKeyPair()`, on another thread so that other requests don't wait for it.

- The **Public Key** is stored unencrypted in PEM format in `tenants.publicKey`.
- The **Private Key** is encrypted before DB storage using AES-256-OCB authenticated encryption (`crypto.createCipheriv("aes-256-ocb", key, iv, { authTagLength: 16 })`):
  - Key: Derived from `env.MASTER_ENCRYPTION_KEY` (32 bytes hex decoded).
  - IV: 15 bytes random (`randomBytes(15)`).
  - Format stored in DB: `${ivHex}:${encryptedHex}:${tagHex}`.
- TOTP MFA secrets (`users.mfaSecret`) use the identical AES-256-OCB encryption functions (`encryptMfaSecret` / `decryptMfaSecret`).

### JWT Sign & Verification (RS256 & HS256)

1. **Access Token (RS256)**:
   - Signed using the tenant's decrypted RSA Private Key.
   - Verified using the tenant's RSA Public Key.
   - Header/Payload format:
     ```json
     {
       "alg": "RS256",
       "typ": "JWT",
       "jti": "<uuid>",
       "iss": "sentinelauth",
       "sub": "<userId>",
       "tenantId": "<tenantId>",
       "email": "<userEmail>",
       "isVerified": true,
       "iat": 1700000000,
       "exp": 1700000900
     }
     ```
   - Lifetime: Defined by `env.JWT_ACCESS_EXPIRY` (default `15m`).
   - Tracked in `sessions` table by saving the SHA-256 hash of the JWT string (`tokenHash`).

2. **Refresh Token (HS256)**:
   - Signed using HMAC-SHA256 with global secret `env.JWT_REFRESH_SECRET`.
   - Payload format:
     ```json
     {
       "sub": "<userId>",
       "tenantId": "<tenantId>",
       "sessionId": "<sessionId>",
       "iss": "sentinelauth"
     }
     ```
   - Lifetime: Defined by `env.JWT_REFRESH_EXPIRY` (default `7d`).
   - Delivered to clients via HttpOnly cookie `sentinel_refresh`.

### Have I Been Pwned (HIBP) Password Integration

Before any password registration or reset (for both tenant admins and end-users), the password is evaluated against Have I Been Pwned using k-Anonymity:

1. Calculates SHA-1 hash of password (`createHash("sha1").update(password).digest("hex").toUpperCase()`).
2. Splices hash: `prefix = sha1.slice(0, 5)`, `suffix = sha1.slice(5)`.
3. Sends HTTP GET to `https://api.pwnedpasswords.com/range/${prefix}` with headers `Add-Padding: true` and `User-Agent: SentinelAuth-HIBP-Check`.
4. Parses line-delimited suffix responses (`HASH_SUFFIX:COUNT`). If a matching suffix is found, registration/reset is rejected with a `ValidationError`.
5. On connection timeout (`env.HIBP_TIMEOUT_MS`) or error: Fails open with a console warning.

---

## 5. Risk Analysis, Anomaly Detection & MFA Engine

### Feature Vector Assembly

During end-user login, a 10-dimensional feature vector is compiled:

```typescript
export interface LoginFeatureVector {
  ip_address: string;
  user_agent: string;
  login_hour: number; // UTC hour 0-23
  fingerprint: string | null; // Client-supplied device fingerprint string
  hour_frequency_score: number; // Fraction of user's past logins occurring at this UTC hour
  geo_lat: number | null; // Latitude from geoip-lite lookup
  geo_lng: number | null; // Longitude from geoip-lite lookup
  geo_velocity_kmh: number; // Calculated speed relative to previous login
  is_new_device: number; // 1 if device fingerprint unseen for user, else 0
  velocity_anomaly: number; // 1 if user accessed > 3 distinct IPs in 5 min, else 0
}
```

### AI Risk Engine Interface & Fail-Open Strategy

The assembled feature vector is transmitted via POST to `${env.AI_ENGINE_URL}/infer` with a timeout of `env.AI_ENGINE_TIMEOUT_MS` (default 5000ms).

- **Returned Body**: `{ risk_score: number, model_version: string }`.
- Score is clamped to range `[0.0, 1.0]`.
- **Fail-Open / Fail-Closed Logic**: If the AI Engine request fails, times out or its answer holds no usable score:
  - If tenant setting `failOpen === true`: Returns neutral score `0.5`.
  - If tenant setting `failOpen === false`: Returns maximum risk score `1.0` (triggering step-up MFA or blocking access).

### Geo Velocity & Impossible Travel Detection

- Uses `geoip-lite` to resolve client IP to `(lat, lng)`.
- Calculates distance between current location and `lastLoginLat`/`lastLoginLng` using the Haversine formula ($R = 6371\text{ km}$):
  $$\Delta\sigma = 2 \arcsin\left(\sqrt{\sin^2\left(\frac{\Delta\phi}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\left(\frac{\Delta\lambda}{2}\right)}\right)$$
  $$d = R \cdot \Delta\sigma$$
- Computes velocity in km/h: $v = \frac{\max(0,\ d - 100\text{ km})}{\max(\Delta t,\ 1\text{ min})}$. The 100 km allow for how roughly IP addresses are located, about 50 km for each. Times under a minute count as a minute.
- Velocity is 0 when both addresses are in the same country and the city of at least one is unknown (`onlySameCountryKnown()` in `src/lib/geoip.ts`, looked up from `lastLoginIp`, or in the risk check API from the last learned check). The data puts such an address at one fixed point of its country, so the distance says nothing. Between two countries it is computed as usual.
- If $v > 900\text{ km/h}$ (commercial jet speed limit), an `impossible_travel_detected` risk log is inserted with feature diagnostics.

### Velocity Anomaly & Multi-IP Flagging (`src/lib/velocity-anomaly.ts`)

- Maintains a Redis Sorted Set at key `velocity:{tenantId}:{userId}`.
- Members: `ip`, Score: Unix timestamp.
- Sliding Window: 300 seconds (5 minutes). Old entries outside window are pruned via `zremrangebyscore`.
- If distinct IP count in 5 minutes (`zcard`) exceeds `3`, a forced MFA flag key `mfa_forced:{tenantId}:{userId}` is set in Redis with a 24-hour TTL (86400 seconds).

### Device Fingerprinting (`src/services/device-fingerprint.service.ts`)

- `isUnseenDevice()` looks up `(tenantId, userId, fingerprintHash)` in `device_fingerprints` during the sign-in and saves nothing. No fingerprint: `false`.
- `checkAndRecordDeviceFingerprint()` saves the device (or updates `lastSeenAt`), only once the sign-in is complete: in `completeLogin()` when no code is needed, otherwise in `verifyMfaChallenge()`. Saving it earlier would let a second try without the code pass as a known device.
- `verifyMfaChallenge()` takes the fingerprint from the `mfa_triggered` row whose `features.challenge_id` is the challenge's `otp_tokens.id`, because the SDK doesn't send it again with the code.

### MFA decision (`decideMfa()` in `src/services/auth.service.ts`)

First match wins; the reason is stored as `features.mfa_reason`.

| Order | Condition                                                                              | `mfa_reason`                 |
| ----- | -------------------------------------------------------------------------------------- | ---------------------------- |
| 1     | `mfa_forced` flag set (many IPs)                                                       | `velocity_forced`            |
| 2     | Unseen device or no fingerprint, and 4 or more `wrong_password` failures in 60 minutes | `wrong_passwords_new_device` |
| 3     | `riskScore >= riskThreshold`                                                           | `risk_threshold`             |
| 4     | The user has an authenticator app                                                      | `user_enrolled`              |

### Credential Stuffing Guard (`src/lib/credential-stuffing.ts`)

Blocks a source for 30 minutes after 20 failed logins in 10 minutes, whichever accounts they were for. The source is the visitor's address (next section). If the tenant's server supplied it, it is prefixed with the tenant (`{tenantId}:{ip}`), so it only ever blocks inside that tenant. If it is unknown, nobody is blocked and only the tenant rate limit applies.

- Failures are kept in the sorted set `stuffing:{source}`. Member: `${timestamp}:${email}`, score: timestamp. Window: 600 seconds.
- At 20 the source is blocked by `block:{source}` with a 1800-second TTL. `credentialStuffingGuard` then answers HTTP 429 with `Retry-After`.
- Codes (sign-up, password reset, two-factor) are counted the same way, but apart from passwords (`codesFrom()`), so mistyped codes never stop a password sign-in. Customers' own logins and codes have the same guards (`dashboardLoginGuard`, `customerCodeGuard`).
- An IPv6 visitor counts as its `/64` network, since one visitor usually has a whole one.
- A successful login calls `recordSuccessfulLogin(source, email)`, which removes only that email's failures. Clearing them all would let an attacker start over with an account of their own.

### Limits on one account (`src/lib/account-limits.ts`)

These hold wherever the requests come from, so changing address doesn't help. They use the token buckets of section 6.

| What                                                                                            | At once | Per hour | Per day |
| ----------------------------------------------------------------------------------------------- | ------- | -------- | ------- |
| Wrong passwords for one login: an app and an email, or the dashboard and an email               | 100     | 50       | 300     |
| Wrong two-factor codes, and wrong passwords or codes when turning two-factor off, for each user | 10      | 10       | 30      |
| Emailed sign-in codes, for each user                                                            | 5       | 10       | 30      |

- The token is taken before the check, so guesses sent at the same moment all count. It is given back unless the answer was wrong.
- At the limit the check isn't run at all, not even for the right answer: HTTP 429 with `Retry-After`.
- **Known addresses:** the last 20 addresses that gave the right password (`known-addresses:*`, 90 days) are let through the password limit, so a stranger's guesses don't keep the owner out.
- An email without an account has the same password limit; otherwise the limit would show who has one.
- A password reset clears all three and the known addresses. Deleting a user clears the known addresses too.

### The visitor's address (`visitorIp()` in `src/lib/client-ip.ts`)

Every `/api/auth/*` route uses it for the audit log, GeoIP, impossible travel, the velocity check, the risk score, `lastLoginIp` and (as `signInSource()`) the limits and blocks above.

| Request                                                              | Visitor's address                                                      |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Publishable key (browser, or a script posing as one)                 | The connecting IP. `X-SentinelAuth-Client-IP` is ignored               |
| Secret key, with the visitor's address in `X-SentinelAuth-Client-IP` | The header's                                                           |
| Secret key without that header, or with an unusable value            | Unknown (`null`): not logged, and location and velocity checks skipped |
| Secret key during the tenant's legacy window (`legacyKeysUntil`)     | The connecting IP: the key may still be in public JavaScript           |

- `tenantContext` sets `isTenantServer` for the middle two rows: a verified secret key, no `Origin`, not in the legacy window.
- Unusable: not a single IP address, has a zone (`%eth0`), or is private (`10.0.0.0/8`, `100.64.0.0/10`, `172.16.0.0/12`, `192.168.0.0/16`, loopback, link-local, `fc00::/7`). A private address is almost always the app's own proxy, sent for every visitor; counting it would block the whole app. `::ffff:1.2.3.4` is stored as `1.2.3.4`.
- Why unknown and not the server's address: that puts all users in one place, looks like impossible travel when the app moves or adds servers, and more than 3 servers would force MFA on an account.
- With an unknown location the model scores an ordinary login 0.01 to 0.08 (known: 0.00 to 0.02), far below the default MFA threshold of 0.7.

---

## 6. Rate Limiting & Redis Token Bucket (`src/lib/rate-limiter.ts`)

Per-tenant and per-IP rate limiting is executed via an atomic Lua script executed in Redis (`ratelimit:{key}`).

### Lua Script Algorithm:

```lua
local key = KEYS[1]
local now = tonumber(ARGV[1])
local max_tokens = tonumber(ARGV[2])
local refill_rate = tonumber(ARGV[3])
local window = tonumber(ARGV[4])

local bucket = redis.call('HMGET', key, 'tokens', 'last_refill')
local tokens = tonumber(bucket[1])
local last_refill = tonumber(bucket[2])

if tokens == nil then
  tokens = max_tokens
  last_refill = now
end

local elapsed = now - last_refill
local refill_amount = elapsed * refill_rate
tokens = math.min(max_tokens, tokens + refill_amount)
last_refill = now

local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end

redis.call('HMSET', key, 'tokens', tokens, 'last_refill', last_refill)
redis.call('EXPIRE', key, window)

local reset_in = math.ceil((1 - tokens) / refill_rate)
if reset_in < 0 then reset_in = 0 end

return { allowed, math.floor(tokens), reset_in }
```

### Preset Configurations:

Burst, then refill per second:

| Paths                                                                                      | Per IP                                        | Per tenant   |
| ------------------------------------------------------------------------------------------ | --------------------------------------------- | ------------ |
| `/api/auth/*`, except the next row (`SIGN_IN_RATE_LIMITS`)                                 | 40, 2/s (`AUTH_RATE_LIMIT`)                   | 400, 20/s    |
| `/api/auth/refresh`, `transport-confirm`, `cookie-clear`, `logout` (`SESSION_RATE_LIMITS`) | 100, 10/s                                     | 1,000, 100/s |
| Other `/api/*` (`DEFAULT_RATE_LIMIT`)                                                      | 100, 10/s                                     | 100, 10/s    |
| `/oauth/*`                                                                                 | 40, 2/s (shares the `AUTH_RATE_LIMIT` bucket) | none         |

- **Why these numbers**: a tenant gets ten times what one address gets, so no single computer can use up an app's limit. 20/s lets all 50,000 monthly users of a Pro app sign in within two hours, at two or three requests each. It is also close to what a small server can do in Argon2 checks (about 110 ms each), so an app under attack can't slow the others down much. Refreshes are cheap and happen on every page load, hence their own, larger buckets.
- **Requests from a tenant's server** (secret key, no `Origin`) stand for many users. Before the key is checked they are charged to a separate `ratelimit:server:*` bucket for that IP, with the per-tenant numbers. After `tenantContext`, `apiTenantRateLimit` applies the strict per-IP limit to `signInSource()` (see the Credential Stuffing Guard), if it is known, and then the tenant limit.
- Key structure: `ratelimit:{ip|server|tenant}:{limit name}:{identity}`.
- Response Headers added to every request: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`. They describe the bucket with the fewest tokens left.

---

## 7. HTTP Application Setup & Middleware Pipeline (`src/index.ts`)

### Middleware Sequence

Requests flow through middleware in the following order:

```
[Incoming Request]
       │
       ▼
 1. onError Handler (Global exception handler)
       │
       ▼
 2. logger() (method, path, status and time; query strings are left out)
       │
       ▼
 3. requestSizeLimit (64 KB, webhooks 1 MB; more -> 413 PAYLOAD_TOO_LARGE)
       │
       ▼
 4. cors() (/dashboard and /tenants: DASHBOARD_ORIGINS, with credentials)
       │
       ▼
 5. requestId (Injects/reads X-Request-ID header)
       │
       ▼
 6. IP rate limit (before the API key is checked; see section 6)
       │
       ▼
 7. dashboardOriginGuard (/dashboard/* -> changes only from the dashboard)
       │
       ▼
 8. tenantContext (/api/* -> Validates Bearer Secret Key, sets tenantId/Name/Settings)
       │
       ▼
 9. Route Handlers (/health, /tenants, /dashboard, /api/auth)
```

On `SIGTERM` the server stops accepting requests, finishes the ones that are running and the emails still being sent, then closes its connections (`src/lib/shutdown.ts`).

### Middleware Implementations (`src/middleware/`)

- **`tenantContext` (`src/middleware/tenant-context.ts`)**:
  - Extracts `Authorization: Bearer <key>`. A `pk_` prefix means a publishable key (matched as is against `publishableKey`, or `previousPublishableKey` before its expiry); anything else is a secret key (SHA-256, matched against `secretKeyHash` or `previousSecretKeyHash` before its expiry).
  - Verifies `tenant.isVerified === true` (otherwise throws `ForbiddenError`).
  - Publishable key without an `Origin` header: accepted from a mobile app whose id (`X-SentinelAuth-App`) is in the setting `mobileApps`, and `isMobileApp` is set. Another id: `403 APP_NOT_ALLOWED`. No id (a server call): `403 PUBLISHABLE_KEY_SERVER_USE`. The id is a setting, not a proof: any program can send it. Requests with an `Origin` are browsers, whatever else they send. `tenantOriginGuard` then checks the origin against `allowedOrigins`.
  - Secret key with an `Origin` header (a browser call): `403 SECRET_KEY_IN_BROWSER`, unless `legacyKeysUntil` is in the future, in which case it is accepted with an `X-SentinelAuth-Warning` header and `legacyBrowserUseAt` is recorded.
  - Sets context variables: `c.set("tenantId")`, `c.set("tenantName")`, `c.set("tenantSettings")`, `c.set("apiKeyType")`.
- **`userAuth` (`src/middleware/user-auth.ts`)**:
  - Protects user-authenticated routes. Reads `X-User-Token` header.
  - Fetches tenant's `publicKey` from DB.
  - Verifies RS256 JWT signature and claims (`sub`, `tenantId`).
  - Computes SHA-256 hash of token string.
  - Runs DB lookup within `withTenant(tenantId)` RLS context: checks `sessions` table for matching `tokenHash` and `userId`.
  - Validates `isRevoked === false` and `new Date() <= expiresAt`.
  - Sets context variable: `c.set("userId")`.
- **`dashboardOriginGuard` (`src/middleware/dashboard-origin.ts`)**:
  - For `/dashboard/*` requests that change something. `Origin` must be one of `DASHBOARD_ORIGINS`; without it, `Sec-Fetch-Site` must be `same-origin` or `none`, or missing too (a script). Otherwise `403 ORIGIN_NOT_ALLOWED`. `SameSite=Strict` alone doesn't keep out pages on our other subdomains.
- **`dashboardAuth` (`src/middleware/dashboard-auth.ts`)**:
  - Protects dashboard administration routes.
  - Reads cookie `dashboard_session`.
  - Hashes token string (SHA-256) and queries `tenant_sessions` table.
  - Validates session expiry.
  - Sets context variables: `c.set("tenantId")`, `c.set("tenantName")`, `c.set("tenantSettings")`.

---

## 8. API Route Specifications & Request/Response Flows

### Health Route

#### `GET /health`

- **Auth**: None.
- **Handler**: Pings Redis (`redis.ping()`) and PostgreSQL (`SELECT 1`).
- **Response** (`200 OK` or `503 Service Unavailable`):
  ```json
  {
    "status": "ok",
    "timestamp": "2026-08-19T15:00:00.000Z",
    "services": {
      "postgres": "healthy",
      "redis": "healthy"
    }
  }
  ```

---

### Tenant Management Routes (`/tenants`)

#### `GET /tenants/:tenantId/.well-known/jwks.json`

- **Middleware**: IP rate limit only (`DEFAULT_RATE_LIMIT`); public, no key.
- **Flow**: Looks up the tenant -> returns its current signing key as a JSON Web Key Set. Unknown, malformed and unverified tenant ids all return `404 NOT_FOUND`.
- **Response** (plain JWKS, no `success` envelope; `Cache-Control: public, max-age=300`):
  ```json
  {
    "keys": [
      {
        "kty": "RSA",
        "n": "…",
        "e": "AQAB",
        "alg": "RS256",
        "use": "sig",
        "kid": "…"
      }
    ]
  }
  ```
- `kid` is the key's RFC 7638 thumbprint. Access tokens carry the same `kid` in their header, so JWKS clients pick the key by it. After `POST /dashboard/keys/signing/rotate` the set holds only the new key.

#### `POST /tenants/register`

- **Body**: `{ name: string, adminEmail: string, password: string (min 12) }`
- **Existing email**: a verified account answers `409 CONFLICT`. An unverified one gets a new code instead (see [Unverified accounts](#unverified-accounts)).
- **Flow**: Validates body schema -> Checks if `adminEmail` exists -> Checks HIBP database -> Hashes password with Argon2id -> Inserts `tenants` record (`isVerified: false`) -> Generates 6-digit numeric OTP -> Inserts `otp_tokens` record -> Sends verification email via Gmail OAuth2 API.
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "data": {
      "message": "Registration successful. Check your email for a verification code."
    },
    "timestamp": "..."
  }
  ```

#### `POST /tenants/verify-email`

- **Body**: `{ adminEmail: string, otp: string (6 digits), password?: string, name?: string }`. `password` and `name` become the account's; see [Unverified accounts](#unverified-accounts).
- **Flow**: Fetches unverified tenant -> Matches SHA-256 hash of OTP against `otp_tokens` -> Marks token `usedAt = NOW()` -> Generates 2048-bit RSA keypair -> Encrypts RSA private key via AES-256-OCB -> Generates 32-byte hex raw API Secret Key and SHA-256 hash -> Updates tenant (`isVerified: true`, `publicKey`, `secretKeyHash`, `privateKeyEncrypted`).
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": {
      "tenantId": "uuid",
      "publicKey": "-----BEGIN PUBLIC KEY-----\n...",
      "publishableKey": "pk_ + 48 hex chars",
      "secretKey": "sk_ + 64 hex chars",
      "message": "Email verified. Store your secret key securely- it will not be shown again."
    },
    "timestamp": "..."
  }
  ```

#### `POST /tenants/forgot-password`

- **Body**: `{ adminEmail: string }`
- **Flow**: Queries tenant by admin email. If exists and verified: invalidates prior unused password reset tokens, generates new 6-digit OTP, inserts `otp_tokens` entry, dispatches email. Returns generic message to prevent email enumeration.

#### `POST /tenants/reset-password`

- **Body**: `{ adminEmail: string, otp: string, newPassword: string (min 12) }`
- **Flow**: Verifies OTP -> Performs HIBP check on `newPassword` -> Hashes new password with Argon2id -> Updates `tenants.passwordHash` -> Deletes all active `tenant_sessions` for tenant -> Logs `tenant_password_reset` event to `risk_logs`.

---

### Dashboard Routes (`/dashboard`)

#### `POST /dashboard/login`

- **Body**: `{ adminEmail: string, password: string }`
- **Unverified account**: `403 EMAIL_NOT_VERIFIED` with any password, and a new code is emailed; see [Unverified accounts](#unverified-accounts).
- **Limits**: `dashboardLoginGuard` per address and the password limit per login (section 5).
- **Flow**: Authenticates tenant admin credentials -> Generates random 32-byte hex session token -> Inserts SHA-256 hash into `tenant_sessions` (24h TTL) -> Sets HttpOnly, SameSite=Strict cookie `dashboard_session`.

#### `POST /dashboard/logout`

- **Middleware**: `dashboardAuth`
- **Flow**: Deletes session record from `tenant_sessions` matching `dashboard_session` cookie hash -> Deletes cookie.

#### `GET /dashboard/me`

- **Middleware**: `dashboardAuth`
- **Response**: `{ tenantId, tenantName, settings: { riskThreshold, failOpen }, plan: { id, phase, foundingOffer } }`

#### `PUT /dashboard/me`

- **Middleware**: `dashboardAuth`
- **Body**: `{ name: string (2 to 100 characters) }`
- **Flow**: Renames the app and logs `settings_updated` with the old and new name.
- **Response**: `{ tenantId, tenantName }`

#### `GET /dashboard/settings` & `PUT /dashboard/settings`

- **Middleware**: `dashboardAuth`
- **PUT Body**: `{ riskThreshold?: number (0.0 - 1.0), failOpen?: boolean }`
- **Flow**: Merges and validates settings object, updates `tenants.settings` JSONB column.

#### Custom Domain & Verification Routes

- `GET /dashboard/domain` returns the configured domain, domain status,
  verification instructions, effective transport mode, and transport version.
- `POST /dashboard/domain` sets or updates a pending custom domain. Re-posting
  the same domain is idempotent.
- `POST /dashboard/domain/verify` verifies CNAME, TXT, and HTTPS health probe
  checks, never downgrading an already-active domain.
- `DELETE /dashboard/domain` removes a body-mode domain and is blocked while
  the tenant transport mode is cookie.
- Transport metadata uses an absolute `hostUrl` origin (`scheme://host[:port]`)
  only; it does not include a path or emit a hostname without its scheme.
- Verification performs a CNAME/TXT check and an HTTPS probe. The probe uses
  `https.request` with a custom connect-time `dns.lookup` callback. Every
  resolved IPv4/IPv6 address is checked against `net.BlockList`; private,
  loopback, link-local, CGNAT, benchmarking (`198.18.0.0/15`), unspecified,
  unique-local, and IPv4-mapped private addresses are rejected. This prevents
  DNS rebinding between a separate pre-check and the connection lookup.
- Probe responses are capped at 4096 bytes. A five-second `AbortSignal.timeout`
  enforces a total wall-clock request deadline (the socket idle timeout is
  retained as an additional guard), and `agent: false` disables pooled
  connections. Redirects are not followed, and successful bodies must contain
  `{ "service": "sentinelauth" }`.

#### Background domain re-verification (Section 7.10)

- `src/services/domain-recheck.service.ts`, started from `src/index.ts` next to
  the refresh cleanup job. A pass runs at startup and every 6 hours.
- Checks every tenant whose `domain_status` is `verified`, `active` or
  `degraded` and whose `domain_checked_at` is older than 6 hours (5-minute
  slack), using the same `runDomainChecks` as `POST /dashboard/domain/verify`
  (CNAME, TXT, and the hardened `executeSecureProbe` with the connect-time
  lookup). Success means all three checks pass.
- State machine, counted in `tenants.domain_check_failures` (migration
  `0010_domain_recheck.sql`):
  - `active`: success resets the streak to 0; the second consecutive failure
    sets `degraded`. `effectiveMode` then falls back to `body`, `hostUrl`
    becomes null, and `transport_version` bumps. The tenant's choice
    (`settings.tokenTransport`) is not changed.
  - `degraded`: success restores `active` (version bumps); failures keep
    counting.
  - `verified`: success promotes to `active`; failures only count.
  - A fully successful manual verify also resets the streak. Setting or
    removing a domain resets it.
- Each state change runs in a transaction that locks the tenant row
  `FOR UPDATE`, applies the `verifyCustomDomain` domain-changed guard (domain
  and verification token unchanged, otherwise nothing is written), and bumps
  the version through `shouldBumpTransportVersion`. If `domain_checked_at`
  changed while the checks ran (for example a manual verify succeeded), the
  job's result is discarded as stale, so a late failure never downgrades a
  freshly verified domain.
- `verifyCustomDomain` now decides the final status from the locked row, not
  from its pre-check snapshot, so a failing manual verify cannot write
  `active` back over a domain the job degraded meanwhile.
- Runs never overlap: an in-process flag plus a Postgres advisory lock
  (`pg_try_advisory_lock(hashtext('sentinelauth.domain_recheck'))`), so other
  API instances skip the pass.
- Disabled entirely when `DEV_SKIP_DOMAIN_CHECKS=true`.

#### `GET /internal/domain-allowed?domain=<hostname>` (edge only)

- Mounted at `/internal`, outside `/api`: no `tenantContext`, no tenant CORS,
  no API key. Meant to be the on-demand TLS `ask` URL of the edge proxy.
- `200 { allowed: true, domain }` when a tenant owns the domain with status
  `verified`, `active` or `degraded`; otherwise `404 DOMAIN_NOT_ALLOWED`.
  The query value is lowercased and one trailing dot is removed.
  `verified` is allowed because the edge needs a certificate before the HTTPS
  probe that makes the domain `active` can pass. `degraded` keeps its
  certificate while it recovers.
- Requires `X-Edge-Secret` equal to `EDGE_SHARED_SECRET`, compared with
  `crypto.timingSafeEqual` like `extractRequestHost`. Fails closed:
  - `EDGE_SHARED_SECRET` unset: `503 EDGE_SECRET_NOT_CONFIGURED`.
  - Header missing or wrong: `401 EDGE_SECRET_INVALID`.

#### Example: Caddy on-demand TLS (documentation only, not shipped)

Caddy cannot add headers to its `ask` request, so the example asks a
loopback-only site that forwards to the API with the shared secret. Not
validated with a Caddy binary in this repository; check it with
`caddy validate` before use.

```caddyfile
{
	on_demand_tls {
		# Caddy appends ?domain=<name>
		ask http://127.0.0.1:9180/internal/domain-allowed
	}
}

# Loopback-only shim that adds X-Edge-Secret to the ask request.
http://127.0.0.1:9180 {
	bind 127.0.0.1
	handle /internal/domain-allowed {
		reverse_proxy {$SENTINEL_API_UPSTREAM} {
			header_up X-Edge-Secret {$EDGE_SHARED_SECRET}
		}
	}
	respond 404
}

# Tenant custom domains (CNAME to EDGE_CNAME_TARGET).
https:// {
	tls {
		on_demand
	}

	# Never expose edge-only routes through tenant domains.
	respond /internal/* 404

	reverse_proxy {$SENTINEL_API_UPSTREAM} {
		# transportContext trusts X-Forwarded-Host only with a matching secret.
		header_up X-Forwarded-Host {host}
		header_up X-Edge-Secret {$EDGE_SHARED_SECRET}
	}
}
```

`SENTINEL_API_UPSTREAM` is the API address seen from the edge (for example
`127.0.0.1:3000`). `EDGE_SHARED_SECRET` must match the API's value (at least
32 characters).

#### `GET /dashboard/keys`

- **Middleware**: `dashboardAuth`
- **Response**: `publishableKey`, `publicKey` (PEM), `jwksUrl`, `previousPublishableKeyExpiresAt`, `previousSecretKeyExpiresAt`, `legacyKeysUntil`, `legacyBrowserUseAt` (expired times are returned as `null`). Never returns a secret.

#### `POST /dashboard/keys/secret/roll`

- **Middleware**: `dashboardAuth`
- **Flow**: New `sk_` key -> current hash moves to `previousSecretKeyHash`, valid 24 hours -> logs `secret_key_rolled`. No sessions are revoked.
- **Response**: `secretKey` (shown once), `previousKeyExpiresAt`.

#### `POST /dashboard/keys/secret/revoke-previous`

- **Middleware**: `dashboardAuth`
- **Flow**: Turns the previous secret key off at once instead of after 24 hours, for a key that leaked -> logs `previous_secret_key_revoked`.

#### `POST /dashboard/keys/publishable/roll`

- **Middleware**: `dashboardAuth`
- **Flow**: New `pk_` key -> current key moves to `previousPublishableKey`, valid 24 hours -> logs `publishable_key_rolled`. No sessions are revoked.
- **Response**: `publishableKey`, `previousKeyExpiresAt`.

#### `POST /dashboard/keys/signing/rotate`

- **Middleware**: `dashboardAuth`
- **Flow**: New RSA 2048-bit key pair (private key encrypted) -> revokes ALL sessions of the tenant (tokens signed with the old key no longer verify) -> logs `signing_key_rotated`. API keys are unchanged.
- **Response**: `publicKey`, `revokedSessions`.

#### `GET /dashboard/audit-logs`

- **Middleware**: `dashboardAuth`
- **Query Params**: `eventType` (comma-separated list, each matching `^[a-z][a-z0-9_]{0,63}$`; unknown well-formed types return an empty page), `user` (email substring), `ip` (prefix), `minRisk` (0..1), `mfa` (`true`/`false`), `fromDate` (ISO), `toDate` (ISO), `page` (default 1), `limit` (1..100, default 20).
- **Flow**: Queries `risk_logs` left-joined with `users` on `userId`, filtered by `tenantId` and the filters above (LIKE input is escaped). Returns `{ entries, total, page, limit, totalPages }`. Scored entries carry `features.score_source` (`model` or `fallback`), `features.model_version` and `features.risk_threshold`; `login_failed` carries `features.reason`; MFA-completed `login_success` carries `features.completed_via` (`mfa`, `recovery_code` or `phone_replaced`).

#### `GET /dashboard/audit-logs/event-types`

- **Middleware**: `dashboardAuth`
- **Flow**: Returns the event types present in the tenant's `risk_logs` with their counts (feeds the dashboard's grouped event select).

#### `GET /dashboard/analytics/overview`

- **Middleware**: `dashboardAuth`
- **Query Params**: `days` (1..365, default 30).
- **Flow**: Returns totals (attempts, successes, failures, MFA challenges and outcomes, average risk, active and new users, security alerts, fallback scores), daily and hourly series, ten risk bands of width 0.1 with the tenant threshold, risk-signal frequencies, MFA and failure reasons, and the most targeted accounts. A sign-in attempt is a `login_failed`, an `mfa_triggered`, or a direct `login_success` (`mfa_triggered = false`).

#### `GET /dashboard/users`

- **Middleware**: `dashboardAuth`
- **Query Params**: `search` (email substring search), `page`, `limit`.
- **Flow**: Returns paginated list of tenant users.

#### `DELETE /dashboard/users/:id`

- **Middleware**: `dashboardAuth`
- **Flow**: GDPR compliance deletion, in one transaction. Locks the user -> removes who, where and with which browser from their `risk_logs` rows (user, address, browser, fingerprint, location, `features`; event and time stay) -> deletes the user, and with it sessions, codes, devices and linked Google accounts -> logs `gdpr_user_deleted`. Then forgets the addresses they signed in from.

---

### Owner Routes (`/dashboard/owner`)

For the dashboard login named in `OWNER_EMAIL` only. Everyone else gets `404 NOT_FOUND`; the owner without two-factor gets `403 OWNER_NEEDS_TWO_FACTOR`. Every POST takes `{ "code": "123456" }`, a fresh code from the owner's authenticator app.

- `GET /overview`: number of customers and users, and website visits of the last 30 days.
- `GET /accounts?search=&status=active|unverified|suspended|closed&page=&limit=`: customers' accounts.
- `POST /accounts/:id/suspend`, `/resume`, `/close`, `/reopen`: answers `{ deletesAt }`. `409` when it makes no sense, for the owner's own account, and (`PLAN_STILL_PAID`) when closing an account that still pays through Paddle.
- `POST /accounts/:id/export`: the account's users, without passwords, secrets or addresses.

While an account is suspended or closed, `/api/*` answers `403 APP_SUSPENDED`, and a dashboard login with the right password `403 ACCOUNT_SUSPENDED` or `ACCOUNT_CLOSED`.

### Website Visits (`POST /visits`)

Body `{ "page": "/pricing" }`, sent by our own website without cookies. Always answers 200; unknown pages and bots aren't counted.

### Server Routes (`/api/users`, `/api/risk`)

For the customer's own server, with the secret key (`middleware/tenant-server.ts`). A publishable key, or a request with an `Origin` header, is refused. `openapi.json` describes every operation, and `tests/openapi.test.ts` holds it against the routes and their answers; docs-site makes the API reference from it.

`/api/users` lists (newest first, by cursor, `email` for an exact match), reads, blocks, unblocks and deletes the tenant's users, and lists and ends their sessions. Blocking, unblocking and deleting run the same code as the dashboard's Users page, with the same audit entries and webhooks. Changing anything here or in `openapi.json` also concerns `packages/node`.

### End-User Authentication Routes (`/api/auth`)

_All routes under `/api/auth` require `tenantContext` middleware (Bearer Secret Key)._

#### Unverified accounts

Anyone can sign up with someone else's email, so an account belongs to nobody until the emailed code is entered. The same rules hold for an app's users (`/api/auth/*`) and for tenants (`/tenants/*`, `/dashboard/login`); see `services/signup-code.service.ts`.

- Signing in with **any** password (`403 EMAIL_NOT_VERIFIED`) or signing up again (`201`) emails a new code and cancels the old one. The message says what happened, for example that the next code is available in a minute.
- The password sent **with the code** becomes the account's password. Send the one the person just typed. It must pass the sign-up rules (length, HIBP); a refused one doesn't use up the code.
- An attempt with a different password erases the stored one. If the code then comes without a password (SDK 0.2), the account is verified but has none until "Forgot password".
- New codes: 1 a minute, 5 an hour, 10 a day per email and tenant. They count as sign-up emails for the plan limits.

#### `POST /api/auth/register`

- **Body**: `{ email: string, password: string (min 8) }`
- **Existing email**: `409 CONFLICT` if verified, else a new code (see above).
- **Flow**: Checks user duplicate within tenant RLS context -> Evaluates password against HIBP -> Hashes password with Argon2id -> Inserts user (`isVerified: false`) -> Generates 6-digit OTP -> Sends verification email.

#### `POST /api/auth/verify-email`

- **Body**: `{ email: string, otp: string (6 digits), password?: string }`. `password` becomes the account's (see above).
- **Flow**: Validates OTP token hash in `otp_tokens` -> Updates `users.isVerified = true` and the password -> Marks token `usedAt = NOW()`.

#### `POST /api/auth/login`

- **Middleware**: `credentialStuffingGuard`
- **Body**: `{ email: string, password: string, fingerprint?: string }`
- **Flow**:
  1. An unverified account answers `403 EMAIL_NOT_VERIFIED` and gets a new code (see above). Otherwise validates the password.
  2. Resolves IP location via `geoip-lite`.
  3. Calculates Geo Velocity & checks Impossible Travel (> 900 km/h).
  4. Checks whether the device is new to the user. It is saved only when the sign-in completes.
  5. Records login attempt in Redis sliding window for velocity anomaly (> 3 IPs in 5m).
  6. Compiles 10-dimensional `LoginFeatureVector`.
  7. Queries AI Risk Engine -> Obtains `riskScore`.
  8. Evaluates the MFA decision (`decideMfa()`, section 5).
  9. **Branch A: Step-up MFA Required**:
     - Generates 32-byte hex `sessionChallenge`.
     - Stores SHA-256 hash in `otp_tokens` (`type: "mfa_challenge"`, 5m TTL).
     - Logs `mfa_triggered` to `risk_logs`.
     - Returns `{ mfaRequired: true, sessionChallenge, userId }`.
  10. **Branch B: Authentication Successful**:
  - Signs RS256 Access Token with tenant's private key.
  - Inserts session into `sessions` table.
  - Signs HS256 Refresh Token containing `sessionId`.
  - Sets HttpOnly cookie `sentinel_refresh`.
  - Updates user `lastLoginAt`, `lastLoginIp`, `lastLoginLat/Lng`, and updates `loginHourProfile` histogram.
  - Clears velocity flags in Redis.
  - Returns `{ accessToken, mfaRequired: false, userId }`.

#### Sign in with Google (`src/services/oauth.service.ts`)

1. **`GET /oauth/google/start`** (browser navigation, outside `/api`; IP rate limit `AUTH_RATE_LIMIT`). Query: `publishable_key` (`pk_…`), `redirect_uri` (the app page to return to; must be on the tenant's `allowedOrigins`), `code_challenge` (the SDK's own S256 PKCE challenge). Stores `state` → {tenant, return URL, app challenge, Google PKCE verifier, nonce, client id} in Redis for 10 minutes, then redirects to Google (`openid email profile`, PKCE S256, nonce, `prompt=select_account`). Unknown key → 401; bad return URL → 400 (no redirect); Google off → back to the app with `?sentinel_error=google_not_enabled`.
2. **`GET /oauth/google/callback`** (Google returns here: `API_PUBLIC_URL` + this path must be an authorized redirect URI of the Google client). `GETDEL`s the state (single use), exchanges the code with Google's PKCE verifier, verifies the ID token with `google-auth-library` (signature, issuer, audience, expiry) and the nonce. Then finds the user:
   - linked identity (by Google `sub`) → that user;
   - same email, and Google owns the address (`@gmail.com` or a Workspace `hd` claim) → link and email the user. If that account never verified its email, its password is removed and its sessions revoked (blocks pre-registered "pre-hijack" accounts). Logs `oauth_linked`;
   - same email, other domain → `?sentinel_error=account_exists` (logs `oauth_failed`, reason `link_needs_password`);
   - otherwise → new verified user without a password (logs `user_registered` with `auth_method: google`).

   Redirects back to the app with `?sentinel_code=<one-time code>` (Redis, 60 s, single use). No tokens in URLs. Other errors: `access_denied`, `google_failed`, `email_not_verified`.

3. **`POST /api/auth/oauth/exchange`** (normal `/api` middleware: publishable key + allowed Origin). Body `{ code, codeVerifier, fingerprint? }`. `GETDEL`s the code, checks the tenant and the SDK's PKCE verifier, then runs `completeLogin()`, the same risk scoring, MFA decision and session issue as a password login. The response is identical to `/api/auth/login` (MFA challenge, or tokens in the body / cookie). `login_success` rows carry `features.auth_method = "google"`. Invalid code → 401 `OAUTH_CODE_INVALID`.

- **`GET /api/auth/providers`** → `{ google: boolean, turnstileSiteKey: string | null }`: whether the sign-in component should show "Continue with Google", and the site key for the bot check on sign-ups (null: off).
- **`GET /dashboard/google-signin`** → `{ enabled, clientId, hasClientSecret, sharedClientAvailable, redirectUri }`. **`PUT /dashboard/google-signin`** with `{ enabled?, clientId? (null = back to the shared client), clientSecret? }`. The secret is write-only. Turning it on needs the tenant's own client or a shared one. Changes are logged as `settings_updated`.

#### Bot check on sign-ups (`services/bot-check.service.ts`)

Cloudflare Turnstile, for `POST /api/auth/register` (the tenant's own keys, off by default) and `POST /tenants/register` (`TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`, both or neither). The form sends the widget's answer as `botCheckToken`; the API asks Cloudflare's `siteverify`. A missing, made-up, expired or reused answer → 403 `BOT_CHECK_FAILED`.

- **Not checked:** a new code for an unconfirmed account, requests from the tenant's own server (secret key) and Google sign-in.
- **Cloudflare unreachable, or it refuses the secret key:** the sign-up goes through; the sign-up limits still apply. For a tenant's app a `bot_check_skipped` audit row says why.
- **Refused sign-ups to a tenant's app:** a `bot_check_refused` audit row with `reason` `not_passed` (Cloudflare refused the answer), `no_answer` (the SDK reported its version but the form sent no answer) or `no_answer_old_sdk` (neither), and `sdk_version` if known. Like the skipped ones, at most one an hour for each reason.
- **`GET /tenants/sign-up-check`** → `{ turnstileSiteKey }` for the dashboard's own form.
- **`GET /dashboard/bot-check`** → `{ enabled, siteKey, hasSecretKey, sdkVersions, oldSdkSeenAt }`. **`PUT /dashboard/bot-check`** with `{ enabled?, siteKey? (null = remove both keys), secretKey? }`. A new secret key is tried with Cloudflare before it is saved, and is write-only. Changes are logged as `settings_updated`.

#### SDK versions (`services/sdk-version.service.ts`)

From 0.4.0 the SDK adds `?sdk=<version>` to `GET /api/auth/providers`, `POST /api/auth/login` and `POST /api/auth/register`. The API notes per tenant which versions browsers use (Redis sorted set `sdk-seen:<tenantId>`: the last ten, kept 30 days). No version, or one that isn't a version, counts as unknown: SDK 0.3.0 and older, or no SDK. Requests from the tenant's own server aren't noted.

Browsers can send anything here, so it is only used for hints: the dashboard asks for confirmation before turning on the bot check when `oldSdkSeenAt` is set (an unknown version was used last, or within the last 24 hours).

**When a new dashboard feature needs a new SDK:** keep it off by default, make new fields optional, let the SDK ask `GET /api/auth/providers` what is on, name the version it needs on its settings card, and warn there if older versions are in use.

#### Two-factor (`services/two-factor.service.ts`)

The rules are the same for an app's users (`/api/auth/mfa/*`) and for a customer's own dashboard login (`/dashboard/mfa/*`, `userId` null). Answers are sent with `Cache-Control: no-store`.

A recovery code replaces the phone, never the password, and only at the second step of a sign-in. Codes are 120 random bits in Crockford base32, stored as an HMAC-SHA256 with a key derived from `MASTER_ENCRYPTION_KEY` over set, account and code. Nothing changes until the new codes were confirmed: until then the change is a row in `mfa_enrollments`.

#### `POST …/mfa/verify`

- **Body**: `{ sessionChallenge, code }` or `{ sessionChallenge, recoveryCode }`
- **Flow**: Five wrong answers end the sign-in. Wrong app codes also count against the account, wrong recovery codes don't, so nobody can lock the owner out of them. The challenge and the code are used up in the transaction that creates the session. A recovery code emails the owner and returns `recoveryCodesLeft`.

#### `POST /api/auth/mfa/resend`

- **Body**: `{ sessionChallenge }`
- **Flow**: Emails another code for an open sign-in whose code comes by email (400 for an authenticator app), and keeps the sign-in open for another 10 minutes. Two per sign-in, and each counts towards the codes an account may be sent. Earlier codes work until they expire, so a late email is still good. The five tries stay the same, and earlier wrong codes from that address still count.

#### `POST …/mfa/recover`, `/recover/confirm`, `/recover/finish`

A lost phone. `{ sessionChallenge, recoveryCode }` emails the owner (no email, no change) and returns `{ setupToken, secret, qrCodeDataUri }`; `{ setupToken, code }` returns `{ recoveryCodes }`; `{ setupToken }` replaces the phone and the codes, ends all other sessions and signs in.

#### `POST …/mfa/setup`, `/confirm`, `/enable`

Signed in. `{ password }`, or `{ emailCode }` from `POST …/mfa/email-code` for accounts without a password, returns the QR code; `{ setupToken, code }` returns the codes; `{ setupToken }` turns two-factor on.

#### `POST …/mfa/recovery-codes`, `/disable`

Signed in. `{ password | emailCode, code }`. New codes count after `/enable` with their `setupToken`; the old ones work until then.

#### `POST …/change-password`, `GET …/sessions`, `POST …/sessions/end`, `/sessions/end-others`

Signed in; for an app's users under `/api/auth`, for dashboard logins under `/dashboard`. `{ password | emailCode, code?, newPassword }` changes the password, ends all other sessions and emails the owner. `{ sessionId }` ends one session: 404 for one that isn't theirs.

#### `POST /dashboard/users/:id/block`, `/unblock`

Sets or clears `blocked_at`. Blocking ends sessions and open sign-ins; sign-ins then answer `ACCOUNT_BLOCKED` after the right password.

#### `GET /dashboard/audit-logs/export`

The filters of `GET /dashboard/audit-logs`, as a CSV file: streamed, the latest 50,000 rows. Cells that a spreadsheet would run as a formula start with `'`.

#### `/dashboard/webhooks`

- `GET /`, `POST /` `{ url, events }` (answers the secret, once), `PUT /:id` `{ url?, events?, enabled? }`, `DELETE /:id`, `POST /:id/test`, `GET /:id/deliveries`, `POST /deliveries/:id/resend`.
- **Writing:** `emitEvent()` adds rows to `webhook_deliveries` in the transaction of the event itself. Rows about a user are deleted with the user.
- **Sending:** every server looks for due rows every two seconds. It claims a row by moving `next_attempt_at` a minute ahead, so a row whose server stopped is sent again: at least once, maybe twice. Each endpoint has five places at a time.
- **Where to:** only public host names over HTTPS on port 443. `lib/webhook-request.ts` checks the addresses as it connects and doesn't follow redirects.

#### `POST /dashboard/security-link`

`{ token }` from the link in an email. "This wasn't me" sets `frozen_at` and ends sessions and open sign-ins: sign-ins then answer `ACCOUNT_FROZEN` after the right password. A frozen dashboard login doesn't affect the customer's app.

#### `POST /dashboard/users/:id/reset-two-factor`

`{ password, code? }` of the customer. Turns the user's two-factor off; for a frozen account it also removes the password. For customers themselves there is `scripts/customer-2fa.ts`.

#### `POST /api/auth/refresh`

- **Flow**: Reads `sentinel_refresh` cookie -> Verifies HS256 Refresh Token signature -> Checks `sessions` table for active/unrevoked session -> Issues new RS256 Access Token and rotated HS256 Refresh Token -> Updates session `tokenHash` and `expiresAt` in DB -> Updates cookie.

#### `POST /api/auth/logout`

- **Middleware**: `userAuth`
- **Flow**: Hashes current `X-User-Token` -> Marks session `isRevoked = true` in `sessions` table -> Deletes `sentinel_refresh` cookie.

#### `POST /api/auth/delete-account`

- **Middleware**: `userAuth`
- **Body**: `password`, or `emailCode` for accounts without a password (from `POST /api/auth/mfa/email-code`). Also `code` from the authenticator app when two-factor is on.
- **Flow**: Refused with `403 ACCOUNT_DELETION_OFF` unless the tenant has a registered mobile app (`mobileApps`). Proves the owner, then deletes the user like `DELETE /dashboard/users/:id` does. In the same transaction it checks that the proof still holds, so a password or two-factor changed in between stops it.

---

## 9. Error Handling Architecture (`src/utils/error.ts` & `response.ts`)

### Exception Hierarchy (`AppError`)

```
AppError (statusCode: 500, code: "INTERNAL_ERROR")
 ├── ValidationError (400, "VALIDATION_ERROR")
 ├── AuthenticationError (401, "AUTHENTICATION_ERROR")
 ├── ForbiddenError (403, "FORBIDDEN")
 ├── NotFoundError (404, "NOT_FOUND")
 ├── ConflictError (409, "CONFLICT")
 └── RateLimitError (429, "RATE_LIMITED") [property: retryAfter]
```

`RateLimitError(seconds, reason?, advice?)` makes one message for people from its parts, for example "Too many wrong attempts. Try again in 2 minutes. If that wasn't you, reset your password.", and `Retry-After` for programs.

### Error Response Envelope Format:

```json
{
  "success": false,
  "error": {
    "message": "Invalid email or password.",
    "code": "AUTHENTICATION_ERROR"
  },
  "timestamp": "2026-08-19T15:00:00.000Z"
}
```

### Success Response Envelope Format:

```json
{
  "success": true,
  "data": { ... },
  "timestamp": "2026-08-19T15:00:00.000Z"
}
```

### Unhandled & PostgreSQL Errors:

- PostgreSQL duplicate constraint error code `23505` is caught by `answerError()` (`app.onError`) and mapped to `409 Conflict`.
- Unhandled JavaScript exceptions are logged to stderr and return `500 Internal Server Error` without leaking stack traces.

---

## 10. Data Types & Shared Contracts (`@sentinelauth/types`)

The API shares exact TypeScript response interfaces with the SDK and Dashboard packages via `packages/types/src/index.ts`:

```typescript
export interface AuthResponse {
  accessToken: string;
  mfaRequired: boolean;
  riskScore?: number;
}

export interface TenantRegistrationResponse {
  tenantId: string;
  publicKey: string;
  secretKey: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    message: string;
    code: string;
  };
  timestamp: string;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  timestamp: string;
}

export interface LoginSuccessResponse {
  accessToken: string;
  mfaRequired: false;
  userId: string;
}

export interface LoginMfaResponse {
  mfaRequired: true;
  sessionChallenge: string;
  userId: string;
}

export type LoginResponse = LoginSuccessResponse | LoginMfaResponse;

export interface AuditLogEntry {
  id: string;
  eventType: string;
  riskScore: number | null;
  mfaTriggered: boolean;
  ipAddress: string | null;
  userAgent: string | null;
  fingerprint: string | null;
  geoLat: string | null;
  geoLng: string | null;
  features: Record<string, number> | null;
  userEmail: string | null;
  createdAt: string;
}

export interface AuditLogPage {
  entries: AuditLogEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
```

---

## 11. Refresh Token Transport: Per-Tenant Cookie and Body Modes

> The global `REQ_BODY_TOKENS` flag was removed. Transport is now chosen per tenant (`settings.tokenTransport`) and per request by `computeTransportContext` in `src/lib/transport.ts`; see `TENANT_TRANSPORT_PROGRESS.md` for the design and migration rules.

SentinelAuth provides two refresh-token transport mechanisms:

1. **Cookie Mode** (needs a verified custom domain that the request is served on): Stores refresh tokens in an `HttpOnly`, `SameSite=Strict` cookie (`sentinel_refresh`). Recommended for first-party, same-origin or custom-domain architectures.
2. **Body/Storage Mode** (the default for every other tenant): Emits and consumes refresh tokens strictly via JSON request/response payloads. Designed for third-party, cross-origin SPAs where browser third-party cookie restrictions (Safari ITP, Chrome Privacy Sandbox) prevent credentialed cookies.

### 11.1 Configuration (`src/config/env.ts`)

- Transport is not an environment setting: see the note at the top of this section.
- `REFRESH_SUCCESSOR_ENC_KEY`: 64-hex-character AES-256-GCM symmetric key used to encrypt successor refresh tokens stored in `refresh_token_history`.
- `REFRESH_IDLE_TTL`: Inactivity timeout string (default `"7d"`). Sliding window renewed on each refresh.
- `REFRESH_ABSOLUTE_TTL`: Maximum session lifetime string (default `"30d"`). Hard ceiling never extended by rotation.
- `MOBILE_REFRESH_IDLE_TTL`, `MOBILE_REFRESH_ABSOLUTE_TTL`: The same two limits for sessions that began in a registered mobile app (defaults `"90d"` and `"365d"`).
- `REFRESH_GRACE_SECONDS`: Grace period window in seconds (default `10`).

### 11.2 Database Schema (`src/db/schema/refresh-token-history.ts` & `sessions.ts`)

- **`refresh_token_history`**:
  - `id`: UUID primary key.
  - `tenant_id`: UUID foreign key references `tenants(id)` on delete cascade.
  - `session_id`: UUID foreign key references `sessions(id)` on delete cascade.
  - `token_hash`: SHA-256 hex string of the refresh JWT (unique).
  - `created_at`: Timestamp with time zone.
  - `consumed_at`: Timestamp with time zone, set when rotated.
  - `successor_ciphertext`: AES-256-GCM encrypted ciphertext of the newly issued successor token (with IV + auth tag).
  - RLS enabled with `FORCE ROW LEVEL SECURITY`.
- **`sessions` table additions**:
  - `refresh_idle_expires_at`: Sliding idle expiration timestamp.
  - `refresh_absolute_expires_at`: Absolute session boundary timestamp.

### 11.3 Rotation, Grace Window & Successor Encryption (`src/services/refresh-issuance.service.ts`)

- **Rotation with Single-Flight Serialisation**: Each refresh call locks the session (`FOR UPDATE`) before it reads the presented token's history row, so concurrent refreshes of one session run one after the other, whichever token they present.
- **Grace Window Replay**: If a client replays an already-consumed refresh token within `REFRESH_GRACE_SECONDS`, the server decrypts and re-emits the existing `successor_ciphertext` idempotently without rotating. This protects against lost responses and network retries.
- **Replay Outside Grace**: Replaying a consumed token past the grace period indicates token theft. The entire session family is instantly revoked (`sessions.is_revoked = true`).
- **Mobile Sessions**: A sign-in from a registered app (`isMobileApp`) puts `mobile: true` in the signed refresh token, and every rotation copies it. The refresh request itself decides nothing. These sessions differ in two ways:
  - They use the `MOBILE_*` limits. Their token is valid until the absolute limit; the session row enforces the idle limit.
  - **Lost answer**: outside the grace window, the token consumed last is still accepted while its successor is unused. The app gets a new token, and the unused successor counts as consumed from then on. Any older token, or the retired successor after its own grace window, revokes the family as above.
- **Expiry Enforcement**:
  - If `NOW() > refresh_absolute_expires_at`: Family revoked with `401`.
  - If `NOW() > refresh_idle_expires_at`: Family revoked with `401`.
  - If session has `NULL` expiries (session created in cookie mode): rejected with `401 TRANSPORT_MISMATCH`.

### 11.4 Route Behaviors in Body Mode

- **`POST /api/auth/login` & `POST /api/auth/mfa/verify`**:
  - Return `{ ...result, refreshToken: "<token>" }` in the JSON response.
  - Sets **no** `Set-Cookie` header.
- **`POST /api/auth/refresh`**:
  - Reads `{ refreshToken: "<token>" }` from the JSON body.
  - Rotates token and returns `{ accessToken: "<newAt>", refreshToken: "<newRt>" }`.
- **`POST /api/auth/logout`**:
  - Accepts `{ refreshToken: "<token>" }` in the JSON body.
  - Revokes the entire session family even if the access token is already expired.
- **User Authentication (`src/middleware/user-auth.ts`)**:
  - In body mode, validates session existence and revocation status from JWT claim `sessionId`, without requiring stored access token hash equality. This ensures Tab A's existing access token remains valid when Tab B refreshes.

### 11.5 Per-Tenant CORS & Origin Enforcement (`src/middleware/tenant-origin.ts`)

- Non-browser clients without an `Origin` header are permitted.
- Browser requests validate `Origin` against `tenantSettings.allowedOrigins`.
- Allowed origins receive uncredentialed CORS headers (`Access-Control-Allow-Origin: <origin>`, `Access-Control-Allow-Credentials` omitted).
- Disallowed origins receive `403 Forbidden` before route handlers execute. `tenantContext` first calls `letPageReadAnswer()`, so the page can read this and a wrong-key error (no credentials) and show the reason.
- OPTIONS preflight on `/api/*` is handled prior to tenant authentication with `204 No Content`.

### 11.6 Maintenance Cleanup (`src/services/refresh-cleanup.service.ts`)

- Background job running via `adminPool`:
  - Periodically nulls `successor_ciphertext` for consumed rows whose grace window has passed.
  - Deletes history rows for revoked sessions or sessions whose absolute expiry exceeded 1 day in the past.
