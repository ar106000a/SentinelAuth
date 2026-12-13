# Changelog

## 0.2.0 — @sentinelauth/sdk and @sentinelauth/react

### Added

- `useAuth()` (`status`, `user`, `isSignedIn`, `signOut`, `getToken`),
  `<SignedIn>`, `<SignedOut>` and `<RequireAuth>` in the React package.
- `appearance` prop on the provider and every component, mapped to the
  `--sentinel-*` CSS variables; components accept `className` and `style`.
- SDK: `getUser()`, `isAuthenticated()`, `onAuthChange()`, the `auth-change`
  event and `getValidAccessToken()` (refreshes shortly before expiry).
- `SentinelAuthLoginFlow` `onForgotPassword`; logout button `label`.
- The React bundle is marked `"use client"`, so Next.js server layouts can
  render the provider directly.

### Changed

- The MFA step says where the code is: "we emailed you a code" or "open your
  authenticator app" (the API now returns `mfaMethod`).
- MFA setup starts on a "Set up authenticator app" button instead of an
  empty QR code.
- One-time-code inputs accept autofill and fast typing.
- `@sentinelauth/types` is bundled into the SDK: one package to install.

## Unreleased

### Breaking changes

- Removed the client-selected `tokenTransport` option from the SDK and the
  `SentinelAuthProvider` props. Transport is selected through tenant settings
  and server response metadata.
- Removed `tokenTransport` from the `useSentinelAuth()` return value. Use
  `getTransportState()` to inspect the effective transport.
- Existing sessions must sign in again after a tenant changes transport mode.

### Fixed

- Closed a custom-domain DNS rebinding gap by validating resolved addresses
  inside the HTTPS probe's connect-time lookup, adding `198.18.0.0/15` to the
  probe BlockList, and enforcing a five-second total probe deadline.
- Reconciled the cookie/cookie/body transport state and retained the previous
  cookie host until reverse migration confirmation succeeds.
- Preserved refresh-token state on network and 5xx failures; only 401/403
  refresh responses expire the session.
- Allowed login to resolve after token persistence without waiting for the
  forward migration requests.
- Prevented late cross-tab refresh messages from restoring an obsolete token
  to shared storage.
