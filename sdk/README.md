# @sentinelauth/sdk

Drop-in authentication for any web app: sign-in, sign-up, password reset,
two-factor authentication and silent session handling, backed by
SentinelAuth's adaptive risk engine. Ships as framework-free Web Components
you can theme with CSS variables, plus a small JavaScript client.

Using React or Next.js? Install [`@sentinelauth/react`](https://www.npmjs.com/package/@sentinelauth/react)
instead: it wraps everything below in a provider, hooks and components.

## Install

```bash
npm install @sentinelauth/sdk
```

You need two values from the SentinelAuth dashboard: your **API URL** and your
**publishable key** (`pk_…`, under API keys).

## Quick start (5 minutes)

```html
<sentinel-auth-flow id="login"></sentinel-auth-flow>

<script type="module">
  import { SentinelAuth } from "@sentinelauth/sdk";
  import "@sentinelauth/sdk/components"; // registers the <sentinel-auth-*> elements

  const auth = new SentinelAuth({
    apiUrl: "https://api.your-sentinelauth.com",
    // Dashboard → API keys. Publishable keys are safe in browser code;
    // never put the secret key (sk_…) here.
    publishableKey: "pk_…",
  });

  const login = document.getElementById("login");
  login.setSdk(auth);
  login.addEventListener("sentinel-auth-complete", () =>
    location.assign("/app")
  );

  // Restores a previous session silently on page load.
  await auth.ready;
  if (auth.isAuthenticated()) location.assign("/app");
</script>
```

`<sentinel-auth-flow>` handles the whole sign-in, including the step-up code
when SentinelAuth decides a login is risky ("we emailed you a code") or the
user has an authenticator app.

## Session helpers

```js
await auth.ready; // startup restore finished
auth.isAuthenticated(); // boolean
auth.getUser(); // { id, email, tenantId, isVerified, expiresAt } | null
const token = await auth.getValidAccessToken(); // refreshes if about to expire; null if signed out

const stop = auth.onAuthChange((user) => {
  // fires on sign-in, token refresh, sign-out and session expiry
});

await auth.logout();
```

Send the access token to your backend as `Authorization: Bearer <token>` and
verify it there. Client checks are for UX only.

### Verifying tokens on your backend

Copy the **JWKS URL** from the dashboard's API keys page and point any JWT
library at it. For example, with [`jose`](https://github.com/panva/jose):

```ts
import { createRemoteJWKSet, jwtVerify } from "jose";

const jwks = createRemoteJWKSet(
  new URL(
    "https://api.sentinelauth.org/tenants/<tenant-id>/.well-known/jwks.json"
  )
);

const { payload } = await jwtVerify(token, jwks, {
  issuer: "sentinelauth",
  algorithms: ["RS256"],
});
// payload.sub is the user id; payload.tenantId, payload.email
```

The library fetches and caches the key and picks it by the token's `kid`, so a
signing-key rotation needs no change on your side. Rotating signs every user
out, so tokens signed with the old key stop working at once. If you'd rather
not fetch keys, verify with the PEM public key from the same page (RS256,
issuer `sentinelauth`).

Events on the `auth` instance: `auth-change`, `session-expired`, `signed-out`,
`transport-changed`.

### Emails that aren't confirmed yet

The components handle this by themselves. With your own forms, `login()` throws
a `SentinelAuthError` with the code `EMAIL_NOT_VERIFIED` and emails a new code:

```js
try {
  await auth.login(email, password);
} catch (err) {
  if (err.code !== "EMAIL_NOT_VERIFIED") throw err;
  const code = await askForEmailedCode(err.message); // your own UI
  await auth.verifyEmail(email, code, password);
  await auth.login(email, password);
}
```

Always pass the password the person just typed to `verifyEmail()`, after
`register()` too. It becomes the account's password, so one set earlier by
someone else who signed up with their email never counts. Calling `register()`
again also sends a new code.

## Sign in with Google

Turn it on in Dashboard → Settings → Sign in with Google. `<sentinel-auth-flow>`
then shows a "Continue with Google" button and finishes the sign-in when the
user comes back, with the same risk check and MFA step as a password sign-in.
Google returns the user to the page the button was on, so that page must be
on one of your allowed origins.

Without the components:

```js
const { google } = await auth.getSignInProviders(); // show your own button?
await auth.signInWithGoogle(); // navigates to Google; returns here afterwards

// On the page Google returns to:
const result = await auth.handleOAuthCallback(); // null if this isn't a return
if (result?.mfaRequired) {
  // ask for the code, then auth.verifyMfa(result.sessionChallenge, code)
}
```

When `result.mfaMethod` is `"email"`, `auth.resendMfaCode(result.sessionChallenge)`
sends another code, up to two times. Earlier codes keep working until they expire.

`handleOAuthCallback()` throws a `SentinelAuthError` with a readable message
when the user cancelled or Google sign-in failed (`error.code`:
`access_denied`, `account_exists`, `email_not_verified`, `google_failed`,
`google_not_enabled`, `signups_paused`). Accounts created through Google have no password until
the user sets one through "Forgot password?".

## Two-factor and recovery codes

The components do all of this by themselves, from version 0.5.0:

- `<sentinel-auth-mfa-setup>` asks for the password again, shows the QR code,
  checks the first code and shows 10 recovery codes. Two-factor is on only after
  the user confirms that they saved them.
- `<sentinel-auth-flow>` takes a recovery code in place of the phone: to sign in
  once, or to set up a new phone.
- `<sentinel-auth-recovery-codes>` shows how many codes are left and makes new
  ones.

Users get an email about every change. If they lose their phone and their codes,
you can reset their two-factor under Users in the dashboard.

With your own screens:

```js
// Turning it on. Accounts without a password (Google) use an emailed code:
// await auth.sendMfaEmailCode(), then { emailCode } instead of { password }.
const { setupToken, qrCodeDataUri } = await auth.setupMfa(undefined, {
  password,
});
const { recoveryCodes } = await auth.confirmMfa(undefined, setupToken, code);
// …show the codes, and once the user has saved them:
await auth.enableMfa(undefined, setupToken);

// Signing in without the phone, once:
await auth.verifyRecoveryCode(sessionChallenge, recoveryCode);

// Signing in with a lost phone:
const phone = await auth.startPhoneReplacement(sessionChallenge, recoveryCode);
const fresh = await auth.confirmPhoneReplacement(phone.setupToken, code);
// …show fresh.recoveryCodes, and once they are saved:
await auth.finishPhoneReplacement(phone.setupToken); // signed in
```

`undefined` stands for the signed-in user's own access token.

## Password and sessions

From version 0.6.0, for a user who is signed in:

```js
// Signs out all their other devices, and sends them an email. Add `code` from
// the authenticator app if two-factor is on. Accounts without a password
// (Google) set a first one: await auth.sendMfaEmailCode(), then { emailCode,
// newPassword }.
await auth.changePassword(undefined, { password, newPassword });

// Where they are signed in, this device first.
const sessions = await auth.getSessions();
// [{ id, current, device: "Chrome on macOS", ipAddress, createdAt, lastUsedAt }]

await auth.endSession(undefined, sessions[1].id);
await auth.endOtherSessions();
```

`undefined` stands for the signed-in user's own access token. A device that was
signed out notices at its next refresh, within 15 minutes.

## Bot check on sign-ups

Stops scripts from creating fake accounts. Turn it on in Dashboard → Settings →
Bot check on sign-ups, with your own free Cloudflare Turnstile keys. The sign-up
component then does everything by itself. It needs version 0.4.0 or later: with
an older one nobody could sign up. The settings show which versions your
visitors use.

If your site sends a Content Security Policy, allow
`https://challenges.cloudflare.com` in `script-src` and `frame-src`.

With your own form, show
[Turnstile's widget](https://developers.cloudflare.com/turnstile/get-started/)
and pass its answer to `register()`. Each answer works once:

```js
const { turnstileSiteKey } = await auth.getSignInProviders(); // null: check is off
// …show the widget with this key; its callback gives you the answer
await auth.register(email, password, { botCheckToken: answer });
```

Without a valid answer `register()` throws a `SentinelAuthError` with the code
`BOT_CHECK_FAILED`. Sign-ups sent from your own server with the secret key are
not checked.

## Components

Every element needs `element.setSdk(auth)`. Events bubble and are composed.

| Element                                          | Purpose                                | Main events                                                                            |
| ------------------------------------------------ | -------------------------------------- | -------------------------------------------------------------------------------------- |
| `<sentinel-auth-flow>`                           | Sign-in with MFA step-up               | `sentinel-auth-complete`, `sentinel-login-error`, `sentinel-forgot-password-requested` |
| `<sentinel-auth-register-flow>`                  | Sign-up + email verification           | `sentinel-register-complete`, `sentinel-register-error`                                |
| `<sentinel-auth-password-reset-flow>`            | Forgot / reset password                | `sentinel-reset-password-success`, `sentinel-reset-password-error`                     |
| `<sentinel-auth-mfa-setup>`                      | Turn on an authenticator app (QR code) | `sentinel-mfa-setup-complete`                                                          |
| `<sentinel-auth-recovery-codes>`                 | Recovery codes left, and new ones      | `sentinel-recovery-codes-renewed`                                                      |
| `<sentinel-auth-mfa-disable>`                    | Turn two-factor off                    | `sentinel-mfa-disable-complete`, `sentinel-mfa-disable-error`                          |
| `<sentinel-auth-logout-button label="Sign out">` | Sign out                               | `sentinel-logout-complete`, `sentinel-logout-error`                                    |

Lower-level pieces (`<sentinel-auth-login>`, `<sentinel-auth-otp>`,
`<sentinel-auth-register>`, `<sentinel-auth-forgot-password>`,
`<sentinel-auth-reset-password>`) are also exported for custom flows.

## Theming

Components render in Shadow DOM and read `--sentinel-*` CSS variables, which
inherit through the shadow boundary. Set them on any ancestor:

```css
.auth-card {
  --sentinel-font-family: Inter, system-ui, sans-serif;
  --sentinel-primary-color: #0f766e;
  --sentinel-primary-hover-color: #115e59;
  --sentinel-button-text-color: #fff;
  --sentinel-text-color: #1c1917;
  --sentinel-muted-text-color: #78716c;
  --sentinel-border-color: #d6d3d1;
  --sentinel-error-color: #be123c;
  --sentinel-success-color: #047857;
  --sentinel-background-color: transparent;
  --sentinel-input-background: #fff;
  --sentinel-border-radius: 10px;
  --sentinel-spacing: 1rem;
  --sentinel-padding: 0;
  --sentinel-max-width: 100%;
  --sentinel-qr-size: 180px;
  --sentinel-qr-background: #fff;
  --sentinel-secret-background: #f5f5f4;
}
```

## How sessions are stored

- The access token (15 minutes by default) lives in memory only.
- The refresh token is kept by the transport your tenant selects in the
  dashboard: **body** mode stores it through a `StorageAdapter` (default:
  `localStorage`), **cookie** mode keeps it in an `HttpOnly` cookie on your
  verified custom auth domain. Switching modes migrates signed-in users
  silently.
- Tabs share one session per tenant per browser (cross-tab locks and
  `BroadcastChannel`). This is by design: signing out in one tab signs out
  every tab of that app, and two different users cannot be signed in to the
  same tenant in one browser profile at once. Use separate browser profiles
  for that.

Pass `storage` to the constructor to provide your own adapter
(`getItem` / `setItem` / `removeItem`, sync or async).

## Mobile apps

For Expo and React Native use
[`@sentinelauth/expo`](https://github.com/ar106000a/SentinelAuth/tree/main/packages/expo#readme).
It builds on `@sentinelauth/sdk/core`, this client without the parts that need a
browser (from version 0.6.0).

Apps in the stores have to let people delete their account:
`deleteAccount(undefined, { password })`, plus `code` when two-factor is on. It
works once a mobile app is registered in your dashboard, and then on your website
too.

## Requirements

Modern browsers (ES2020, Custom Elements, Shadow DOM). Works on `http://`
during local development.

## License

MIT
