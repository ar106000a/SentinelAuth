# Tenant transport browser acceptance

Run this checklist against a local development API and browser-hosted app. It
does not edit the machine's hosts file or start services. Keep the two origins
genuinely cross-site for the body-transport checks; `localhost:3000` and
`localhost:4000` are same-site.

## Local setup

1. Choose unused hostnames and map them to `127.0.0.1` in the local hosts file
   (macOS/Linux: `/etc/hosts`; Windows:
   `C:\Windows\System32\drivers\etc\hosts`). For example:

   ```text
   127.0.0.1 app.sentinel.test auth.sentinel.test app.client.test auth.other.test
   ```

2. Run the API in development with:

   ```text
   DEV_SKIP_DOMAIN_CHECKS=true
   DEV_HOST_PORT=<API_HTTP_PORT>
   ```

   `DEV_SKIP_DOMAIN_CHECKS` is development-only and the API refuses it in
   production. `DEV_HOST_PORT` must be the API's listening port. Keep the app
   and API on HTTP for this local-only procedure.

3. Configure a test tenant with an active custom domain of
   `auth.sentinel.test`, cookie transport enabled, and the app's origin
   `http://app.sentinel.test:<APP_PORT>` allowed. The domain must be active:
   the SDK only receives a host URL for active domains. Use a disposable tenant
   and test account.

## Cookie transport: same-site, cross-origin

1. Open the app at `http://app.sentinel.test:<APP_PORT>` in Chrome, Firefox,
   and Safari. Sign in, complete MFA if prompted, and wait for transport
   reconciliation.
2. In the network panel, verify the migration refresh and confirmation target
   `http://auth.sentinel.test:<API_HTTP_PORT>`, use credentials, and succeed.
3. In browser storage/cookie inspection, verify the refresh cookie is
   HttpOnly, host-only, path `/`, and `SameSite=Strict`. In this dev-only HTTP
   setup it is expected not to have `Secure`; production must use HTTPS and a
   Secure cookie.
4. Reload the page and verify silent restore succeeds using the custom host.
   Log out and verify a cookie-clear request reaches the same host and the
   cookie disappears.

## Body transport: genuinely cross-site

1. Configure a separate test tenant for body transport and allow
   `http://app.client.test:<APP_PORT>` as an origin. Use
   `http://auth.other.test:<API_HTTP_PORT>` as its custom host if one is needed
   for tenant setup. The app and auth hostnames must not share a registrable
   domain.
2. Open `http://app.client.test:<APP_PORT>` in each browser. Sign in, reload,
   refresh an authenticated request, and sign out.
3. Verify login/refresh send no refresh-cookie `Set-Cookie`, refresh sends
   `{ refreshToken }` to `apiUrl` with credentials omitted, and the rotated
   token is stored under the SDK's namespaced storage key. Verify logout sends
   `{ refreshToken }` and clears that key.
4. Repeat with third-party cookies blocked where the browser exposes that
   setting. Body transport should continue to work without cookie access.

## Migration and failure checks

- Force a forward-confirm failure, then sign in again. Confirm the SDK
  reconciles the cookie/cookie/body state and does not lose the body session.
- Force reverse-confirm failure. Confirm the marker remains cookie and the
  old host is retained; allow a later refresh/confirm to succeed and verify
  cookie-clear reaches that old host.
- Simulate offline and HTTP 503 refresh failures. Confirm the stored token and
  in-memory session remain available. Return 401/403 and confirm the SDK emits
  session-expired/signed-out and clears local session state.
- Open two tabs and refresh near-simultaneously. Confirm both remain signed in
  and that a delayed BroadcastChannel message cannot restore a removed refresh
  token.

Record browser version, OS, tenant mode, and observed network/cookie outcomes.
Passing automated DOM tests does not establish Safari ITP behavior; record
Safari results separately.
