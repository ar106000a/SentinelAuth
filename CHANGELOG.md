# Changelog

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
