# Per-Tenant Token Transport — Implementation Log & Agent Handoff

Branch: `feat/tenant-transport` (branched from `feature/p0-6-refresh-token-transport` at `d989ba7`).

---

## Phase 0 — Read-Only Audit Report

### 1. `allowedOrigins` and its Guard
- **Schema**: [api/src/db/schema/tenants.ts](../../api/src/db/schema/tenants.ts) stores `settings` (JSONB) typed as `{ riskThreshold: number; failOpen: boolean; allowedOrigins?: string[] }` (default `{ riskThreshold: 0.7, failOpen: true }`).
- **Validator**: [api/src/validators/settings.validator.ts](../../api/src/validators/settings.validator.ts) defines `allowedOriginSchema` (rejects `*`, requires `http:` or `https:`, rejects non-empty `pathname`, normalizes to `url.origin`) and `updateSettingsSchema` (`riskThreshold`, `failOpen`, `allowedOrigins`).
  - *Note*: Current `allowedOriginSchema` does not yet enforce HTTPS-only except `localhost` / `127.0.0.1` (Section 7.7) — will be tightened in Phase 3/4.
- **Service**: [api/src/services/tenant-settings.service.ts](../../api/src/services/tenant-settings.service.ts) reads/updates `tenants.settings`, preserving `allowedOrigins` (default `[]`).
- **Guard**: [api/src/middleware/tenant-origin.ts](../../api/src/middleware/tenant-origin.ts) (`tenantOriginGuard`) runs on `/api/*` right after `tenantContext`:
  - Currently a no-op when `env.REQ_BODY_TOKENS` is `false`.
  - Allows requests without an `Origin` header.
  - Checks `allowedOrigins.includes(origin)` (no empty-list production block yet), throws `ForbiddenError` on mismatch, and sets uncredentialed CORS headers (`Access-Control-Allow-Origin`, `Allow-Methods`, `Allow-Headers`, `Expose-Headers`).

### 2. Refresh and Cookie Code
- **Global toggle**: [api/src/config/env.ts](../../api/src/config/env.ts) has `REQ_BODY_TOKENS` (boolean, default `false`), `REFRESH_SUCCESSOR_ENC_KEY` (required only when `REQ_BODY_TOKENS=true`), `REFRESH_IDLE_TTL`, `REFRESH_ABSOLUTE_TTL`, `REFRESH_GRACE_SECONDS`.
- **Routes**: [api/src/routes/auth.ts](../../api/src/routes/auth.ts):
  - `setRefreshCookie` / `deleteRefreshCookie` set `sentinel_refresh` (`httpOnly: true`, `secure: env.NODE_ENV === "production"`, `sameSite: "Strict"`, `maxAge: 24 * 60 * 60`, `path: "/"`, no `Domain` attribute).
  - `/login`, `/mfa/verify`, `/refresh`, `/logout` all branch on `env.REQ_BODY_TOKENS`.
- **Services**:
  - [api/src/services/refresh-issuance.service.ts](../../api/src/services/refresh-issuance.service.ts): `issueInitialRefreshToken` branches on `env.REQ_BODY_TOKENS` (cookie mode skips `refresh_token_history` and session `refreshIdleExpiresAt`/`refreshAbsoluteExpiresAt`; body mode writes both). `rotateRefreshToken` implements family rotation, `FOR UPDATE` locking, grace-window replay with `successorCiphertext`, and reuse detection.
  - [api/src/services/auth.service.ts](../../api/src/services/auth.service.ts): `refreshAccessToken` and `logoutUser` branch on `env.REQ_BODY_TOKENS`.
  - [api/src/services/refresh-cleanup.service.ts](../../api/src/services/refresh-cleanup.service.ts): skips cleanup when `!env.REQ_BODY_TOKENS`.
  - [api/src/middleware/user-auth.ts](../../api/src/middleware/user-auth.ts): branches on `env.REQ_BODY_TOKENS` (cookie mode checks `sessions.tokenHash` equality; body mode checks session existence + `!isRevoked` + `!expired`). Must be unified to the P0-6 session check in Phase 2 so cookie-mode rotation works across tabs.

### 3. Settings Validator, Audit Logs, and Dashboard UI
- **Dashboard API**: [api/src/routes/dashboard.ts](../../api/src/routes/dashboard.ts) exposes `GET/PUT /dashboard/settings` and `GET /dashboard/audit-logs`.
- **Audit log validator**: [api/src/validators/audit-log.validator.ts](../../api/src/validators/audit-log.validator.ts) defines `VALID_EVENT_TYPES` enum; `transport_changed` is not yet present.
- **Dashboard UI**:
  - [dashboard/lib/api.ts](../../dashboard/lib/api.ts): typed client (`apiFetch` with `credentials: "include"`).
  - [dashboard/components/app/SettingsForm.tsx](../../dashboard/components/app/SettingsForm.tsx): only edits `riskThreshold` and `failOpen` (no Token Transport card, no Domain section, no Allowed Origins editor yet).
  - [dashboard/components/auth/VerifyEmailFlow.tsx](../../dashboard/components/auth/VerifyEmailFlow.tsx): after email verification, shows API keys with `"Continue to sign in"` -> `/login`.
  - [dashboard/components/auth/LoginForm.tsx](../../dashboard/components/auth/LoginForm.tsx): redirects to `/app` after login. Per user decision, first login will redirect to `/onboarding/domain`.

### 4. Current CORS Code
- [api/src/index.ts](../../api/src/index.ts):
  - When `REQ_BODY_TOKENS=false`: applies `cookieCors` globally (`origin: ["http://localhost:3001", "http://localhost:3002", "http://localhost:3003"]`, `credentials: true`).
  - When `REQ_BODY_TOKENS=true`: handles `/api/*` `OPTIONS` preflight with `Access-Control-Allow-Origin: origin ?? "*"` (no `Vary: Origin`, `Max-Age: 86400`), and applies `dashboardCors` to `/dashboard/*` and `/tenants/*`.
  - *Note*: Preserving `X-Request-ID` in `Allow-Headers` and `Access-Control-Expose-Headers` (`X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-Request-ID`) in Phase 3 per user instruction.

### 5. SDK & React Package
- [sdk/src/index.ts](../../sdk/src/index.ts), [sdk/src/client.ts](../../sdk/src/client.ts), [sdk/src/session-manager.ts](../../sdk/src/session-manager.ts): currently use a static `tokenTransport?: "cookie" | "storage"` config option (default `"cookie"`).
- [packages/react/src/SentinelAuthProvider.tsx](../../packages/react/src/SentinelAuthProvider.tsx) & [packages/react/src/useSentinelAuth.ts](../../packages/react/src/useSentinelAuth.ts): forward and expose `tokenTransport`.

### 6. Conflicts / Notes Found
- **Resolved via user clarification**:
  1. `VerifyEmailFlow` -> `/login` -> `/onboarding/domain` on first login (since `/dashboard/domain` requires `dashboardAuth`).
  2. `tldts` approved as new API dependency.
  3. Existing `X-Request-ID` and `Access-Control-Expose-Headers` preserved on `/api/*` CORS with a comment note.
- **Technical note for Phase 2**: [api/src/middleware/user-auth.ts](../../api/src/middleware/user-auth.ts) still has a `REQ_BODY_TOKENS` branch that checks `sessions.tokenHash` equality in cookie mode; under D1 (unified P0-6 rotation), `userAuth` must always use the session-row validity check (`!isRevoked && now <= expiresAt`).
- **No blocking conflicts** with the spec. Ready for **Phase 1** upon approval.

---

## Phase 1 — Schema, Env, `effectiveMode`, `transportContext`, Version Bumping

### Approach & Changes
1. **Env ([api/src/config/env.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/config/env.ts))**:
   - Added `EDGE_CNAME_TARGET` (required when `NODE_ENV=production`), `EDGE_SHARED_SECRET` (optional), `DEV_SKIP_DOMAIN_CHECKS` (boolean, default `false`, refused when `NODE_ENV=production`), and `DEV_HOST_PORT` (optional positive integer).
   - *Temporary note*: `REQ_BODY_TOKENS` is kept until Phase 2/3 removes all remaining callers in `auth.ts`, `auth.service.ts`, `refresh-issuance.service.ts`, `user-auth.ts`, `tenant-origin.ts`, and `index.ts` so `typecheck` and existing code stay green after each phase.
2. **Database Schema & Migration**:
   - Updated [api/src/db/schema/tenants.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/db/schema/tenants.ts) with `customDomain` (unique, nullable), `domainStatus` (not null, default `'none'`), `domainVerificationToken`, `domainVerifiedAt`, `domainCheckedAt`, `transportVersion` (integer, not null, default `1`), and `settings.tokenTransport` (`'body' | 'cookie'`, default `'body'`).
   - Generated Drizzle migration [api/src/db/migrations/0009_tenant_transport.sql](file:///Users/ali/Vacs/SentinelAuth/api/src/db/migrations/0009_tenant_transport.sql) (and updated `meta/_journal.json` / `meta/0009_snapshot.json`).
3. **Pure Transport Helpers ([api/src/lib/transport.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/lib/transport.ts))**:
   - Implemented `cookieCapable`, `canUseCookieTransport` (returns `true` as single future entitlement hook), `effectiveMode`, `shouldBumpTransportVersion`, `extractRequestHost` (timing-safe `X-Edge-Secret` comparison via `crypto.timingSafeEqual`), and `computeTransportContext`.
4. **Middleware & Context**:
   - Updated [api/src/types/hono.d.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/types/hono.d.ts) with `tenantTransportMeta` and `transportContext`.
   - Updated [api/src/middleware/tenant-context.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/middleware/tenant-context.ts) to select and attach `customDomain`, `domainStatus`, `transportVersion`, and `settings`.
   - Created [api/src/middleware/transport-context.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/middleware/transport-context.ts) and wired it right after `tenantContext` in [api/src/index.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/index.ts).
5. **Settings & Version Bumping**:
   - Added `tokenTransport: z.enum(["body", "cookie"]).optional()` to [api/src/validators/settings.validator.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/validators/settings.validator.ts).
   - Updated [api/src/services/tenant-settings.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/tenant-settings.service.ts) to run `updateTenantSettings` in `adminDb.transaction(...)`, normalize `tokenTransport` (default `'body'`), and atomically increment `transportVersion` when `shouldBumpTransportVersion` is true.
   - *Note*: The `409 DOMAIN_NOT_ACTIVE` guard and `transport_changed` audit log event are scheduled for Phase 4 alongside the domain endpoints.
6. **Tests ([api/src/tests/transport.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/transport.test.ts))**:
   - Added 27 unit tests covering the `effectiveMode`/`cookieCapable` truth table, `shouldBumpTransportVersion` transitions, `extractRequestHost` with/without `EDGE_SHARED_SECRET`, `computeTransportContext`, and `transportContext` middleware.

### Verification
- `tsc --noEmit -p api/tsconfig.json`: passed (0 errors).
- `eslint` on all touched API files: passed (0 errors; 1 pre-existing `no-console` warning in `api/src/index.ts`).
- `vitest run --root api src/tests/transport.test.ts`: 27/27 passed.

### Phase 1 Review Fixes
- **`409 DOMAIN_NOT_ACTIVE` guard**: Updated [api/src/utils/error.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/utils/error.ts) so `ConflictError` accepts an optional `code` (default `"CONFLICT"`), and updated [api/src/services/tenant-settings.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/tenant-settings.service.ts) to throw `ConflictError(..., "DOMAIN_NOT_ACTIVE")` when switching from `body` to `cookie` while `!cookieCapable(...)` (already-cookie tenants with a `degraded` domain can still update unrelated settings).
- **Row locking**: Added `.for("update")` to the `SELECT` inside `adminDb.transaction(...)` in `updateTenantSettings` so concurrent `PUT /dashboard/settings` calls serialize without overwriting sibling keys or reading stale `transport_version` state.
- **Empty-string domain & CHECK constraints**: Switched [api/src/lib/transport.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/lib/transport.ts) from `customDomain !== null` to `Boolean(tenant.customDomain)` and added `tenants_custom_domain_check` (`custom_domain <> '' AND custom_domain = lower(custom_domain)`) and `tenants_domain_status_check` to [api/src/db/migrations/0009_tenant_transport.sql](file:///Users/ali/Vacs/SentinelAuth/api/src/db/migrations/0009_tenant_transport.sql). Applied migration to local Postgres.
- **Env hardening**: Enforced a 32-character minimum on `EDGE_SHARED_SECRET` (when set/non-empty) in [api/src/config/env.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/config/env.ts) and documented that `DEV_HOST_PORT` is only appended to `hostUrl` when `DEV_SKIP_DOMAIN_CHECKS=true`.
- **DB-backed regression tests**: Added [api/src/tests/settings-transport.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/settings-transport.test.ts) (4 DB tests: `409 DOMAIN_NOT_ACTIVE`, `transport_version` increment on switch, preserving `allowedOrigins`/`tokenTransport` on unrelated updates + degraded cookie tenant update, and concurrent `FOR UPDATE` serialization) plus empty-string domain unit tests in [api/src/tests/transport.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/transport.test.ts).
- **Re-verification**: `tsc --noEmit -p api/tsconfig.json` (0 errors), `eslint` (0 errors), `vitest` (31/31 passed across `transport.test.ts` and `settings-transport.test.ts`).

---

## Phase 2 — Unified P0-6 Refresh, Delivery Matrix, Confirm, Cookie-Clear, Logout

### Approach & Changes
1. **Shared Wire Types ([packages/types/src/index.ts](file:///Users/ali/Vacs/SentinelAuth/packages/types/src/index.ts))**:
   - Added `TransportMode`, `TransportCarrier`, `TransportMigration`, `TransportConfirmFailureReason`, `TransportWire`, `TransportConfirmResponse`, `CookieClearResponse`, and optional `transport?: TransportWire` on `LoginSuccessResponse`, `LoginMfaResponse`, `MfaVerifyResponse`, `RefreshResponse`. Rebuilt `@sentinelauth/types`.
2. **Host URL & Matrix Helpers ([api/src/lib/transport.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/lib/transport.ts))**:
   - Installed `tldts` in `@sentinelauth/api`.
   - Implemented `isSameSiteOrigin` (using `tldts`'s `getDomain`, with exact hostname fallback for single-label hosts like `localhost`), `buildHostUrl` (`https` unless `DEV_SKIP_DOMAIN_CHECKS`, `DEV_HOST_PORT` appended only when `DEV_SKIP_DOMAIN_CHECKS=true`, null unless `domainStatus === 'active'` and same-site `Origin`), `buildTransportWire`, and `resolveRefreshMatrix` (all 6 rows of Section 7.2).
3. **Unified P0-6 Refresh & Auth Services**:
   - [api/src/config/env.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/config/env.ts): `REFRESH_SUCCESSOR_ENC_KEY` is now required in all non-test environments (test fallback `"a".repeat(64)`). `REQ_BODY_TOKENS` remains only for `index.ts` and `tenant-origin.ts` until Phase 3 removes them.
   - [api/src/services/refresh-issuance.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/refresh-issuance.service.ts): Removed `REQ_BODY_TOKENS` branching; `issueInitialRefreshToken` always initializes session family expiries and `refresh_token_history`; `rotateRefreshToken` rejects unknown/legacy/expired/revoked tokens with `401 REFRESH_TOKEN_INVALID` and returns `cookieMaxAgeSeconds` (remaining idle lifetime capped by absolute lifetime); added read-only `verifyTransportConfirmToken`.
   - [api/src/services/refresh-cleanup.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/refresh-cleanup.service.ts): Cleanup now runs unconditionally.
   - [api/src/middleware/user-auth.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/middleware/user-auth.ts): Unified to session existence + `!isRevoked` + `now <= expiresAt` so multi-tab cookie rotation does not invalidate other tabs' access tokens.
   - [api/src/services/auth.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/auth.service.ts) & [api/src/services/mfa.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/mfa.service.ts): Unified `refreshAccessToken` and `logoutUser`, added `confirmRefreshToken`, and propagated `cookieMaxAgeSeconds`.
4. **Auth Routes ([api/src/routes/auth.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/routes/auth.ts)) & Errors ([api/src/utils/error.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/utils/error.ts))**:
   - Extended `ForbiddenError` with optional `code`.
   - Updated `POST /api/auth/login` (including `mfaRequired`) and `POST /api/auth/mfa/verify` to deliver via `cookieAllowed ? 'cookie' : 'body'` and include `transport`.
   - Updated `POST /api/auth/refresh` with body-first precedence, `401 REFRESH_TOKEN_MISSING`, cookie-carrier `Origin` allowlist check (`403 ORIGIN_NOT_ALLOWED`), and the 7.2 matrix (`403 HOST_MISMATCH` before rotation).
   - Added `POST /api/auth/transport-confirm` (read-only, HTTP 200 with `migration: 'successful' | 'failed'` and `reason`).
   - Added `POST /api/auth/cookie-clear` (`409 TRANSPORT_IS_COOKIE`, `{ cleared: false }`, or `{ cleared: true }` with `Max-Age=0` cookie).
   - Updated `POST /api/auth/logout` to accept either carrier, revoke the family, and clear the cookie when cookie was sent or `hostMatch` is true.
5. **Tests**:
   - Updated [api/src/tests/auth-body.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/auth-body.test.ts) (`REFRESH_TOKEN_MISSING`).
   - Rewrote [api/src/tests/auth-cookie.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/auth-cookie.test.ts) to use an active custom domain + `Host` + `Origin` headers without weakening cookie-attribute assertions.
   - Added [api/src/tests/tenant-transport-auth.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/tenant-transport-auth.test.ts) covering all 6 matrix rows, `HOST_MISMATCH` non-rotation, D3, D8, grace-window dual-carrier replay, `transport-confirm` (read-only + all failure reasons), `cookie-clear` (all 3 cases), settings-switch non-revocation, and legacy token rejection.

### Verification
- `tsc -p packages/types/tsconfig.json && tsc --noEmit -p api/tsconfig.json`: passed (0 errors).
- `eslint` on all Phase 2 files: passed (0 errors).
- `vitest run --root api src/tests/transport.test.ts src/tests/settings-transport.test.ts src/tests/auth-body.test.ts src/tests/auth-cookie.test.ts src/tests/tenant-transport-auth.test.ts`: **70/70 passed**.

### Phase 2 Review Fixes
- **Row 6 off-host D3 fix & spec ambiguity**: Updated `resolveRefreshMatrix` in [api/src/lib/transport.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/lib/transport.ts) so `cookie` input + `body` mode + `hostMatch === false` returns `{ responseCarrier: "body", migration: "none" }` instead of `both`/`pending`. *Spec ambiguity noted*: Section 7.2 lists `hostMatch: any -> both, pending` for Row 6, which conflicts with D3 ("A refresh cookie is never set on a response to a request that did not arrive on the tenant's custom host"); resolved in the matrix so off-host requests never emit `Set-Cookie`.
- **Idempotent logout**: Updated `POST /api/auth/logout` in [api/src/routes/auth.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/routes/auth.ts) to clear `sentinel_refresh` upfront whenever `shouldClearCookie` is true, and to succeed idempotently (200) when presented with an expired/invalid refresh token (falling through to `userAuth` only if `X-User-Token` is present).
- **`userAuth` `sessionId` guard**: Added `if (typeof payload.sessionId !== "string" || !payload.sessionId)` -> 401 in [api/src/middleware/user-auth.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/middleware/user-auth.ts), and verified all 3 `signJwt(` call sites (`loginUser`, `refreshAccessToken`, `verifyMfaChallenge`) include `sessionId`.
- **`tldts` private suffixes**: Passed `{ allowPrivateDomains: true }` to `getDomain` in `isSameSiteOrigin` ([api/src/lib/transport.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/lib/transport.ts)) so `a.vercel.app` vs `b.vercel.app` is treated as cross-site, while `app.sentinel.test` vs `auth.sentinel.test` is same-site.
- **Cookie `Max-Age` cap**: Updated `computeRefreshCookieMaxAge` in [api/src/services/refresh-issuance.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/refresh-issuance.service.ts) to cap by `parseTtlMs(env.JWT_REFRESH_EXPIRY)` so the cookie never outlives its refresh JWT.
- **Removed silent fallback**: Removed `cookieMaxAgeSeconds ?? 24 * 60 * 60` in [api/src/routes/auth.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/routes/auth.ts) and added `// TODO(Phase 3)` on `assertCookieOriginAllowed` to unify with Phase 3's CORS rewrite.
- **Re-verification**: `tsc --noEmit -p api/tsconfig.json` (0 errors), `eslint` (0 errors, 0 warnings), `vitest` (78/78 passed across `transport.test.ts`, `settings-transport.test.ts`, `auth-body.test.ts`, `auth-cookie.test.ts`, `tenant-transport-auth.test.ts`, `user-auth.test.ts`).

---

## Phase 3 — CORS Rewrite & Removal of `REQ_BODY_TOKENS`

### Approach & Changes
1. **Removed `REQ_BODY_TOKENS` ([api/src/config/env.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/config/env.ts), [api/src/index.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/index.ts))**:
   - Deleted `REQ_BODY_TOKENS` from `envSchema` and `env` type, and removed `cookieCors` and `if (env.REQ_BODY_TOKENS)` branching in `api/src/index.ts` (including unconditionally calling `startCleanupJob()`).
2. **Preflight & Dashboard CORS ([api/src/index.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/index.ts))**:
   - `OPTIONS /api/*` (before `tenantContext`): validates `Origin` via `isSyntacticallyValidOrigin`; if valid, responds `204` with `Access-Control-Allow-Origin`, `Vary: Origin`, `Access-Control-Allow-Credentials: true`, `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS`, `Access-Control-Max-Age: 600`, plus preserved `X-Request-ID` in `Allow-Headers` and `Access-Control-Expose-Headers` (`X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-Request-ID`) with a comment note. Invalid/missing `Origin` returns `204` with `Vary: Origin` and no `Access-Control-Allow-Origin`.
   - `/dashboard/*` and `/tenants/*` keep `dashboardCors`.
3. **Single Shared Origin Guard ([api/src/middleware/tenant-origin.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/middleware/tenant-origin.ts)) & [api/src/routes/auth.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/routes/auth.ts)**:
   - Rewrote `tenantOriginGuard` (runs after `tenantContext` and `transportContext`):
     - No `Origin`: allowed unless `sentinel_refresh` cookie is present (`403 ORIGIN_NOT_ALLOWED`).
     - Empty `allowedOrigins`: blocks all `Origin`s in `NODE_ENV=production`, allows any syntactically valid `Origin` outside production.
     - Non-empty `allowedOrigins`: rejects unlisted `Origin`s with `403 ORIGIN_NOT_ALLOWED`, no CORS headers, and no handler execution.
     - Allowed `Origin`: sets `Access-Control-Allow-Origin`, `Vary: Origin`, `Access-Control-Allow-Credentials: true` iff `transportContext.hostMatch`, and preserved `X-Request-ID` / `Expose-Headers`.
   - Removed the temporary `assertCookieOriginAllowed` helper from `api/src/routes/auth.ts`.
4. **Origin Validator ([api/src/validators/settings.validator.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/validators/settings.validator.ts))**:
   - Tightened `allowedOriginSchema` to require `https:` (except `http:` for `localhost` and `127.0.0.1`), reject credentials/query/hash/path/wildcards, and normalize to lowercase `url.origin`.
5. **Tests**:
   - Updated [api/src/tests/auth-body.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/auth-body.test.ts) (removed `env.REQ_BODY_TOKENS` assignments and updated preflight credential expectation).
   - Added [api/src/tests/cors.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/cors.test.ts) (7 tests covering preflight, 403 with no CORS headers & no rotation, `Allow-Credentials` iff `hostMatch`, no-Origin + cookie 403, empty-list rule in prod vs non-prod, and `allowedOriginSchema`).

### Verification
- `tsc --noEmit -p api/tsconfig.json`: passed (0 errors).
- `eslint` on all Phase 3 files: passed (0 errors).
- `vitest run --root api` (`cors.test.ts`, `auth-body.test.ts`, `auth-cookie.test.ts`, `tenant-transport-auth.test.ts`, `transport.test.ts`, `settings-transport.test.ts`): **82/82 passed**.

### Phase 3 Review Fixes & Notes
- **Error-response CORS preservation**: Verified via test that errors thrown after `tenantOriginGuard` (e.g., `401` wrong password) retain `Access-Control-Allow-Origin`, `Access-Control-Allow-Credentials` (when `hostMatch`), and `Vary: Origin`.
- **`Vary: Origin` on all `/api/*` responses**: `tenantOriginGuard` now sets `Vary: Origin` unconditionally on `/api/*` so caches/edges never mix `Origin` and non-`Origin` responses.
- **`REFRESH_SUCCESSOR_ENC_KEY` startup validation**: Enforced `/^[0-9a-fA-F]{64}$/` in [api/src/config/env.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/config/env.ts) (in addition to requiring it in non-test environments) and typed it as `string`.
- **Additional CORS tests ([api/src/tests/cors.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/cors.test.ts))**: Added tests for post-guard 401 CORS headers, `Origin: "null"` rejection, uppercase `Origin` matching lowercase allowlist, and invalid-origin preflights (`null`, wildcard, malformed).
- **Known limits / architectural notes**:
  - **Pre-guard errors (401 invalid API key, 429 pre-auth rate limit)**: Because `apiPreAuthRateLimit` and `tenantContext` run *before* `tenantOriginGuard`, a 401 (bad API key) or 429 (IP rate limit) response does not carry CORS headers and browsers cannot read the error body (SDKs will observe a `TypeError` / opaque network error). Accepted by spec.
  - **Routes outside `/api`, `/dashboard`, `/tenants`**: `/health` (infrastructure/custom-domain probe) and `/ping` (dev test route) no longer receive global CORS headers; if a browser SPA ever needs to fetch `/health` or a future JWKS endpoint, explicit CORS headers must be added on those routes.

---

## Phase 4 — Domain Endpoints, Settings Updates, Audit Event, Dashboard UI

### Approach & Changes
1. **Health Endpoint ([api/src/routes/health.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/routes/health.ts))**:
   - Added `service: "sentinelauth"` to the JSON response for custom-domain probe verification.
2. **Domain Service & Endpoints ([api/src/services/domain.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/domain.service.ts), [api/src/routes/dashboard.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/routes/dashboard.ts), [api/src/utils/error.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/utils/error.ts))**:
   - Extended `ValidationError` with optional `code` (used for `DOMAIN_INVALID`).
   - Implemented `validateCustomDomain` (lowercase hostname, no scheme/port/path, >= 3 labels, non-apex via `tldts` `subdomain` check).
   - Mounted `GET /dashboard/domain`, `POST /dashboard/domain` (`409 DOMAIN_IN_USE` on duplicate, generates 32-byte hex verification token, returns CNAME & TXT records), `POST /dashboard/domain/verify` (checks CNAME, TXT, and `https://<domain>/health` probe with 5s timeout and `redirect: "manual"`, never downgrades `active`, respects `DEV_SKIP_DOMAIN_CHECKS`), and `DELETE /dashboard/domain` (`409 DOMAIN_IN_USE` when `tokenTransport === "cookie"`).
3. **Settings & Audit Event ([api/src/services/tenant-settings.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/tenant-settings.service.ts), [api/src/validators/audit-log.validator.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/validators/audit-log.validator.ts), [api/src/db/schema/risk-logs.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/db/schema/risk-logs.ts))**:
   - Added `"transport_changed"` to `VALID_EVENT_TYPES` and widened `riskLogs.features` type to `Record<string, unknown>`.
   - `updateTenantSettings` now logs `transport_changed` with `{ from, to }` in `features` inside the same transaction when `tokenTransport` changes.
   - `getTenantSettings` (`GET /dashboard/settings`) now returns `effectiveMode`, `customDomain`, `domainStatus`, `transportVersion`, and `originWarnings` (same-site check against `customDomain`).
4. **Dashboard UI**:
   - [dashboard/lib/api.ts](file:///Users/ali/Vacs/SentinelAuth/dashboard/lib/api.ts): Added typed client functions (`fetchTenantSettings`, `fetchDomainState`, `setCustomDomain`, `verifyCustomDomain`, `deleteCustomDomain`) and extended `updateTenantSettings`.
   - [dashboard/lib/audit-log-format.ts](file:///Users/ali/Vacs/SentinelAuth/dashboard/lib/audit-log-format.ts): Added `"transport_changed"` to `KNOWN_EVENT_TYPES`.
   - [dashboard/components/auth/LoginForm.tsx](file:///Users/ali/Vacs/SentinelAuth/dashboard/components/auth/LoginForm.tsx): Redirects first-time logins (when no domain is configured and onboarding wasn't skipped) to `/onboarding/domain`.
   - [dashboard/app/onboarding/domain/page.tsx](file:///Users/ali/Vacs/SentinelAuth/dashboard/app/onboarding/domain/page.tsx) & [dashboard/components/app/DomainOnboarding.tsx](file:///Users/ali/Vacs/SentinelAuth/dashboard/components/app/DomainOnboarding.tsx): Domain input, DNS records table, Verify button with per-check results, status badge, and **Skip for now** button (client-side only, changes nothing on server).
   - [dashboard/components/app/SettingsForm.tsx](file:///Users/ali/Vacs/SentinelAuth/dashboard/components/app/SettingsForm.tsx): Added Token Transport radio card (with confirmation dialog on switch), Custom Domain section (status badge, Re-verify, Remove disabled in cookie mode), and Allowed Origins editor with API validation errors and same-site warnings.
5. **Tests ([api/src/tests/domain.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/domain.test.ts))**:
   - Added 5 integration tests covering `/health`, `DOMAIN_INVALID`, `DOMAIN_IN_USE`, mocked DNS/HTTP verification flow, `transport_changed` audit log + filter, `originWarnings`, and `DELETE` blocked in cookie mode.

### Verification
- `tsc --noEmit -p api/tsconfig.json`: passed (0 errors).
- `eslint` on all Phase 4 API and dashboard files: passed (0 errors, 0 warnings).
- `vitest run --root api` (full API suite): **36/36 test files passed, 345/345 tests passed**.

### Phase 4 Review Fixes & Notes
- **Verify race guard**: `verifyCustomDomain` in [api/src/services/domain.service.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/services/domain.service.ts) now selects `domainVerificationToken` under `FOR UPDATE` and throws `409 DOMAIN_CHANGED` if `customDomain` or `domainVerificationToken` changed while DNS/HTTP checks were running.
- **`setCustomDomain` hardening**: Re-posting the same hostname is idempotent (returns current state without resetting `active` or bumping version); changing to a different domain while `tokenTransport === "cookie"` returns `409 DOMAIN_IN_USE`; concurrent unique-constraint `23505` errors are mapped to `409 DOMAIN_IN_USE`.
- **DNS rebinding-safe probe**: The HTTPS health probe now performs address validation inside the HTTP client's connect-time DNS lookup instead of relying only on a separate pre-fetch lookup. `defaultDomainVerifyDeps.fetchProbe` uses `https.request(..., { lookup: safeProbeLookup })`; the lookup callback rejects the entire DNS answer if any resolved address is private or disallowed. This closes the public-precheck/private-connect rebinding window. The optional pre-check remains a fast, separate guard.
- **Expanded probe BlockList**: Added `198.18.0.0/15` to the probe blocklist. The blocklist now covers loopback, private RFC1918, link-local, CGNAT, benchmarking, unspecified, unique-local, and link-local IPv6 ranges, plus IPv4-mapped IPv6 private addresses.
- **Total probe deadline**: The probe uses `AbortSignal.timeout(5000)` for a hard five-second wall-clock deadline, in addition to the socket idle timeout, and sets `agent: false` to avoid pooled connections.
- **Probe error classification**: Connect-time blocked addresses use `ProbeBlockedAddressError` with code `PROBE_BLOCKED_ADDRESS`; verification no longer classifies the failure by matching arbitrary message text.
- **Probe hardening & rate limit**:
  - `verifyCustomDomain` resolves the hostname (`dns.lookup(..., { all: true })`) and blocks loopback, private, link-local (`169.254.0.0/16`), CGNAT, benchmarking (`198.18.0.0/15`), unspecified, unique-local, and link-local IPv6 addresses (including IPv4-mapped `::ffff:`) via `net.BlockList` before connecting.
  - `safeProbeLookup` validates every address inside the actual `https.request` lookup, including IPv4-mapped IPv6 dotted and hexadecimal forms; `fetchProbe` caps response body reads at 4 KB (`4096` bytes) before `JSON.parse`.
  - Added `tenantRateLimit(DOMAIN_VERIFY_RATE_LIMIT)` (`10` burst, `0.2/s` refill) on `POST /dashboard/domain/verify` in [api/src/routes/dashboard.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/routes/dashboard.ts).
- **Null JSON body**: `POST /dashboard/domain` safely reads `body?.domain` so a JSON `null` body returns `400 DOMAIN_INVALID` instead of `500`.
- **Dashboard fixes**:
  - [dashboard/components/app/SettingsForm.tsx](file:///Users/ali/Vacs/SentinelAuth/dashboard/components/app/SettingsForm.tsx): Disabled domain Update button when `domainInput` matches `customDomainState`, showed the active-domain removal warning whenever `domainStatus === "active"` with a confirmation dialog before `DELETE /dashboard/domain`, and added a visible warning when `allowedOrigins` is empty.
  - [dashboard/components/auth/LoginForm.tsx](file:///Users/ali/Vacs/SentinelAuth/dashboard/components/auth/LoginForm.tsx) & [dashboard/components/app/DomainOnboarding.tsx](file:///Users/ali/Vacs/SentinelAuth/dashboard/components/app/DomainOnboarding.tsx): Namespaced `sentinel_onboarding_domain_skipped:${tenantId}` per tenant, and called `fetchDomainState({ redirectOnAuthError: false })` on login so a 401 cannot loop.
- **Known limitation (domain squatting)**: A tenant can claim a domain in `pending` state and block the real owner via the unique constraint; noted for future enhancement (e.g., allowing pending-claim takeover upon TXT proof).
- **Tests**: Mocked `hibp.service.js` in [api/src/tests/setup.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/setup.ts), and added regression tests in [api/src/tests/domain.test.ts](file:///Users/ali/Vacs/SentinelAuth/api/src/tests/domain.test.ts) for null JSON body, same-domain re-POST, cookie-mode change 409, SSRF block, DNS rebinding at connect time (including mixed public/private answers), IPv4-mapped IPv6 formats, total-deadline options, and verify race.

---

## Phase 5 — SDK State, Reconcile, Forward & Reverse Migration, React Package

### Approach & Changes
1. **HttpClient ([sdk/src/client.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/client.ts))**:
   - Removed `tokenTransport` from `SentinelAuthConfig` and `HttpClient`.
   - Dynamic `RequestTarget` (`baseUrl` + `credentials`): defaults to `sessionManager.getRequestTarget()` (`hostUrl` + `include` when `marker === "cookie"` and `hostUrl` valid; otherwise `apiUrl` + `omit`). Added `postWithTarget()` for explicit target calls (`login`, `verifyMfa`, `refresh`, `transport-confirm`, `cookie-clear`).
2. **SessionManager & Migration ([sdk/src/session-manager.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/session-manager.ts))**:
   - Added `validateHostUrl` (`https:` required; `http:` allowed only when page protocol is `http:`; rejects path, query, hash, credentials).
   - Added plain-JSON meta persistence (`sentinel_meta_<hash>`) and cross-tab `storage` event listener + `BroadcastChannel` (`META_UPDATED`, `REFRESH_SUCCESS`, `SIGNED_OUT`).
   - Unified startup restore (`ready`) and `refreshIfNeeded()` onto `performRefreshLocked()` inside the Web Lock (`navigator.locks.request`), using a monotonic `refreshGeneration` counter so concurrent callers reuse a freshly rotated token while sequential refreshes always hit the server.
   - Implemented full Section 8.4 `reconcile` table, Section 8.5 forward migration (`body -> cookie` with persist-before-confirm and 6-hour per-version cooldown), Section 8.6 reverse migration (`cookie -> body` with persist-before-confirm and fire-and-forget `cookie-clear`), and Section 8.9 logout (clears access token + stored refresh token, preserves `meta`).
3. **Public SDK API ([sdk/src/index.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/index.ts))**:
   - Ignored deprecated `tokenTransport` option with a single `console.warn`.
   - Added `getTransportState()` and `"transport-changed"` `CustomEvent`.
   - Implemented `preferHost` login routing with `TypeError` fallback to `apiUrl` (clearing `preferHost`), and kept `verifyMfa` on the same base as the login that created the challenge.
   - Stripped both `refreshToken` and `transport` from all public return values (`login`, `verifyMfa`, `refresh`).
4. **React Package ([packages/react/src/SentinelAuthProvider.tsx](file:///Users/ali/Vacs/SentinelAuth/packages/react/src/SentinelAuthProvider.tsx), [packages/react/src/useSentinelAuth.ts](file:///Users/ali/Vacs/SentinelAuth/packages/react/src/useSentinelAuth.ts))**:
   - Removed `tokenTransport` prop and exposed `getTransportState` on `useSentinelAuth()`.
5. **Tests**:
   - Added [sdk/src/tenant-transport.test.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/tenant-transport.test.ts) (9 tests covering `hostUrl` validation, public-result stripping, forward migration with persist-before-confirm call-order spy, confirm failure + 6h cooldown, reverse migration + `cookie-clear` + failure, `preferHost` stale-host fallback, two-tab Web Locks single-flight migration, and remaining reconcile rows).
   - Updated [sdk/src/storage-mode.test.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/storage-mode.test.ts), [sdk/src/client.test.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/client.test.ts), [sdk/src/session-manager.test.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/session-manager.test.ts), [sdk/src/index.test.ts](file:///Users/ali/Vacs/SentinelAuth/sdk/src/index.test.ts), and [packages/react/src/SentinelAuthProvider.test.tsx](file:///Users/ali/Vacs/SentinelAuth/packages/react/src/SentinelAuthProvider.test.tsx).

### Verification
- `@sentinelauth/sdk`: `tsup` build succeeded, `tsc --noEmit` (0 errors), `eslint` (0 errors), `vitest run` (**17/17 test files passed, 165/165 tests passed**).
- `@sentinelauth/react`: `tsup` build succeeded, `tsc --noEmit` (0 errors), `eslint` (0 errors), `vitest run` (**7/7 test files passed, 39/39 tests passed**).

## Phase 5 fixes — 2026-12-12

- Added the missing `cookie / cookie / body` reconcile row: the cookie marker
  becomes authoritative and any obsolete body refresh token is removed.
  The root `tenant_transport.md` mentioned in the task was not present in this
  checkout, so the row is recorded in this progress file and the SDK reference
  table instead.
- Kept the existing host URL while the cookie marker remains active, including
  failed reverse confirmation. A later refresh can retry confirmation and
  clear the cookie from the retained host.
- Refresh now clears session state only for HTTP 401/403. Network and 5xx
  failures are rethrown without clearing the body token, access token, or
  emitting session-expired/signed-out events.
- Login persists its returned refresh token and metadata, then schedules
  forward migration in the background under the cross-tab lock.
- `REFRESH_SUCCESS` broadcasts only the in-memory access token; receiving tabs
  no longer write refresh tokens back to shared storage.
- Logout uses the active request target, sends a body refresh token when
  available, and clears local state even if storage lookup or the request
  fails. It can submit body-mode logout without an access token.
- Added focused tests for reconcile rows 1–7, unknown combinations,
  reverse-confirm retry/host retention, transient and terminal refresh errors,
  non-blocking login migration, stale broadcast messages, and logout target,
  payload, and cleanup.
- Documented the removed React `tokenTransport` prop/hook field as a breaking
  change in `CHANGELOG.md`, the root README, the React README, and
  `sdk/SDK_IMPLEMENTATION_DETAILS.md`.
- Added the local manual browser acceptance procedure at
  `sdk/manual-tests/tenant-transport-browser.md`. It covers `DEV_SKIP_DOMAIN_CHECKS`,
  `DEV_HOST_PORT`, hosts-file setup, same-site cookie transport, genuinely
  cross-site body transport, migration failures, and browser-specific results.

### Fix verification
- SDK full suite: **17 test files, 176 tests passed**.
- React full suite: **7 test files, 39 tests passed**.
- API full suite, serial mode (`--no-file-parallelism --maxWorkers=1`):
  **36 test files, 350 tests passed** after the DNS rebinding deadline and lookup regression fixes.
- The root `pnpm test` Turbo run passed SDK and React but its parallel API run
  failed in two unrelated fixtures: an MFA risk-threshold sanity assertion and
  a duplicate tenant seed (`tenants_admin_email_unique`). Running the same full
  API suite serially passed, avoiding shared-database fixture collisions.
- SDK and React typechecks passed. Changed SDK files lint with **0 errors** and
  33 warnings, primarily test `any` casts. Prettier's whole-file check remains
  non-clean for modified existing files; no broad formatting rewrite was
  applied. The newly added changelog and browser procedure pass Prettier.
- Real-browser acceptance has **not** been run as part of this code change;
  follow the manual procedure above in Chrome, Firefox, and Safari.

### DNS probe deadline and regression-test follow-up — 2026-12-12

- Added `AbortSignal.timeout(5000)` as a hard wall-clock deadline for the HTTPS
  health probe; retained the idle socket timeout and disabled pooled sockets
  with `agent: false`.
- Expanded the connect-time lookup tests to mock the actual `dns.lookup` used
  by `https.request`, proving that private and mixed public/private DNS answers
  are rejected without relying on the earlier verification pre-check.
- Added IPv4-mapped IPv6 regression cases for dotted and hexadecimal forms,
  and changed blocked-address handling to a coded
  `ProbeBlockedAddressError` (`PROBE_BLOCKED_ADDRESS`) rather than message
  substring matching.
- API typecheck, lint for the modified service/test, and focused domain tests
  passed. The full serial API suite passed: **36 files, 350 tests**.
- The root `pnpm test` parallel Turbo run failed in `auth-body.test.ts` with
  unauthorized/missing session state (13 failed assertions); SDK and React
  passed. This is consistent with the existing shared-database fixture
  interference observed in parallel API runs; the full serial API suite passed.

### Host URL canonicalization follow-up — 2026-12-13

- `buildHostUrl` now serializes its result through `URL.origin`, preserving the
  required absolute `scheme://host[:port]` shape for both production HTTPS and
  development HTTP with `DEV_HOST_PORT`.
- SDK metadata is normalized on response, storage read/write, and
  `BroadcastChannel` update. Invalid or bare hostnames are discarded, and
  `preferHost` is disabled unless a valid host URL remains. Login and request
  targets continue to validate before use and fall back to `apiUrl`.
- Added one server test for absolute development `hostUrl` output and two SDK
  tests covering invalid response metadata persistence and invalid stored
  metadata falling back to `apiUrl`.

---

## Part A re-check and test isolation fix — 2026-12-13

- Environment: `sentinelauth_postgres` and `sentinelauth_redis` were stopped
  and were started with `docker start`. The leftover API (3000) and
  reference-app (3002) dev servers were stopped. No `DEV_*` variables were set
  in the shell or `.env`.
- Before the fix: typecheck and lint passed (0 errors). The serial API suite
  passed once (351/351) and failed once (346/351, `auth-cookie.test.ts`). The
  API with `--file-parallelism` failed 1 of 8 runs the same way. Root
  `pnpm test` passed 3/3, but the working tree contains an uncommitted
  `fileParallelism: false` in `api/vitest.config.ts` (not from this session;
  left in place), which hides parallel-only problems.
- Root causes (not shared Redis, `runRefreshCleanup` or rate limits):
  1. A live AI risk engine answers on `127.0.0.1:8000`. Only
     `user-login.test.ts` mocked `getRiskScore`. The model's score is driven
     by `hour_frequency_score` (logins at the current UTC hour / all logins):
     cold start 0.5 gives ~0.001, but once a test user has logins in hour H
     and the run crosses into H+1 the feature is 0 and the score is
     0.79–0.97, above `riskThreshold` 0.7. Plain logins then return
     `mfaRequired`. This explains the mfa-login sanity assertion and the
     auth-body "unauthorized / missing session" failures seen earlier.
  2. TOTP step boundary: the server verifies with otplib's default tolerance
     0. auth-cookie's MFA-disable `afterAll` got `401 Invalid authentication
     code!` at hh:mm:00.134 (code generated in the previous step), leaving
     the user MFA-enrolled, so 5 later cookie tests got no `Set-Cookie`.
  3. `seedTenant`/`seedUser` default emails used `Date.now()`, so two
     parallel files seeding in the same millisecond violated
     `tenants_admin_email_unique`.
- Fix (commit `abf2788`, tests only): `setup.ts` mocks `getRiskScore` to the
  fail-open neutral 0.5 (files that test risk-based MFA keep their own mock);
  `tests/utils/totp.ts` waits out the last 3 s of a step before generating a
  code; seed emails use `randomUUID()`.
- After the fix: root `pnpm test` 3/3 green (API 351, SDK 178, React 39);
  API with `--file-parallelism` 3/3 green.

## Phase 6 — Re-verification job and edge ask endpoint (Section 7.10)

### Changes
- Migration `0010_domain_recheck.sql`: `tenants.domain_check_failures integer
  not null default 0` (consecutive failed background checks).
- `runDomainChecks()` extracted from `verifyCustomDomain` in
  `domain.service.ts` (same CNAME/TXT/`executeSecureProbe` code, no writes).
- `domain-recheck.service.ts`: `nextRecheckState` (pure), `recheckTenantDomain`,
  `runDomainRecheck`, `startDomainRecheckJob` (startup + every 6 h, started in
  `index.ts`).
- `verifyCustomDomain` now decides the final status from the locked row
  instead of its pre-check snapshot, and a fully successful verify resets the
  failure streak. `setCustomDomain`/`deleteCustomDomain` reset it too.
- `routes/internal.ts`: `GET /internal/domain-allowed`, mounted at
  `/internal` outside `/api`.
- Docs: API_IMPLEMENTATION_DETAILS.md sections for the job, the endpoint, and
  a Caddyfile on-demand TLS example (docs only).
- Tests: `domain-recheck.test.ts` (34).

### Deviations
- New column `domain_check_failures` (migration 0010); the spec's data model
  has no failure counter.
- `degraded` domains are rechecked too. The spec lists "verified and active",
  but "success restores active" needs degraded domains to be checked.
- Bug fix outside 7.10: a failing manual verify that read `active` before the
  job degraded the domain used to write `active` back (stale snapshot). Found
  while adding the job; covered by a test that fails on the old code.
- Extra guards beyond the spec: a stale-result check (`domain_checked_at`
  changed during the checks → discard), and a due filter (only domains
  checked more than 6 h ago, 5 min slack) so restarts or several instances
  cannot turn two quick runs into "two consecutive failures".

### Assumptions / ambiguities
- "Success" for the job = all three checks pass (the condition for `active`).
- `verified` + all checks pass → promoted to `active` (what the verify
  endpoint would do). `verified` failures are only counted: the spec defines
  no downgrade target for verified, so none is applied.
- The tenant's choice (`settings.tokenTransport`) is never changed by the job.
  A cookie-choice tenant becomes effective body while degraded and returns to
  cookie when restored.
- `X-Edge-Secret` handling fails closed: `EDGE_SHARED_SECRET` unset →
  `503 EDGE_SECRET_NOT_CONFIGURED` for every request; header missing or wrong
  → `401 EDGE_SECRET_INVALID`. Unknown, missing or empty `domain` → 404.
- Caddy cannot add headers to its `ask` request, so the documented example
  routes the ask through a loopback-only Caddy site that adds
  `X-Edge-Secret`. The Caddyfile was not validated with a Caddy binary.
- The job processes due domains sequentially (each probe is bounded to 5 s).

### Verification
- `pnpm -r typecheck`: pass. `pnpm lint`: 0 errors (api 39 warnings,
  unchanged).
- API serial: 37 files, 385/385. Root `pnpm test` 3/3 green (API 385, SDK
  178, React 39). API with `--file-parallelism` 2/2 green.
