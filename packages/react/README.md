# @sentinelauth/react

React and Next.js bindings for SentinelAuth: one provider, a `useAuth()` hook,
route guards, and themeable sign-in, sign-up, password reset and two-factor
components. Built on [`@sentinelauth/sdk`](https://www.npmjs.com/package/@sentinelauth/sdk),
which is installed with it.

## Install

```bash
npm install @sentinelauth/react
```

You need your **API URL** and **publishable key** (`pk_…`, under API keys) from
the SentinelAuth dashboard.

## Quick start: Next.js App Router (5 minutes)

**1. Provider** (the package is already marked `"use client"`, so a server
`layout.tsx` can render it directly):

```tsx
// app/layout.tsx
import { SentinelAuthProvider } from "@sentinelauth/react";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <SentinelAuthProvider
          apiUrl={process.env.NEXT_PUBLIC_SENTINEL_API_URL!}
          publishableKey={process.env.NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY!}
          appearance={{
            variables: { primaryColor: "#0f766e", borderRadius: "10px" },
          }}
        >
          {children}
        </SentinelAuthProvider>
      </body>
    </html>
  );
}
```

**2. Sign-in page:**

```tsx
// app/login/page.tsx
"use client";
import { SentinelAuthLoginFlow } from "@sentinelauth/react";
import { useRouter } from "next/navigation";

export default function Login() {
  const router = useRouter();
  return (
    <SentinelAuthLoginFlow
      onSuccess={() => router.replace("/dashboard")}
      onForgotPassword={() => router.push("/forgot-password")}
    />
  );
}
```

**3. Protect pages:**

```tsx
// app/dashboard/layout.tsx
"use client";
import { RequireAuth } from "@sentinelauth/react";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RequireAuth fallback={<p>Loading…</p>} redirectTo="/login">
      {children}
    </RequireAuth>
  );
}
```

**4. Use the user anywhere:**

```tsx
"use client";
import { useAuth, SentinelAuthLogoutButton } from "@sentinelauth/react";

export function Account() {
  const { user, getToken } = useAuth();

  async function loadInvoices() {
    const token = await getToken(); // refreshed automatically when near expiry
    return fetch("/api/invoices", {
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  return (
    <div>
      Signed in as {user?.email}
      <SentinelAuthLogoutButton label="Sign out" />
    </div>
  );
}
```

That's the whole integration. Plain React (Vite, CRA) works the same way.

## API

### `<SentinelAuthProvider apiUrl publishableKey appearance? storage?>`

Creates one SDK instance, restores the session silently on load and keeps
auth state in context. `appearance` themes every component inside it.
`publishableKey` is the `pk_…` key from Dashboard → API keys; the older
`apiKey` prop still works but is deprecated.

### `useAuth()`

```ts
const { status, isLoaded, isSignedIn, user, signOut, getToken } = useAuth();
```

- `status`: `"loading" | "authenticated" | "unauthenticated"`
- `user`: `{ id, email, tenantId, isVerified, expiresAt } | null`
- `signOut()`: ends the session (never throws)
- `getToken()`: a valid access token, refreshed if needed, or `null`

Updates on sign-in, refresh, sign-out (in any tab) and session expiry.

### Guards

- `<SignedIn>` / `<SignedOut>`: render children only in that state.
- `<RequireAuth fallback? redirectTo? onUnauthenticated?>`: shows `fallback`
  while the session is restored, then the children, or redirects /
  calls `onUnauthenticated` once when there is no session.

Client-side guards are UX. Your backend must verify the access token on every
request: point a JWT library at the JWKS URL from the dashboard's API keys
page (RS256, issuer `sentinelauth`), or use the PEM public key from the same
page. See the SDK README for an example.

### `useSentinelAuth()`

Every SDK method, for custom UI (`login()`, `signInWithGoogle()`,
`handleOAuthCallback()`, `changePassword()`, `getSessions()`, `refresh()`, …), plus
the raw instance as `sdk` for events (`sdk.addEventListener("session-expired", …)`).

### Components

| Component                       | Props (besides `className`, `style`, `appearance`)            |
| ------------------------------- | ------------------------------------------------------------- |
| `SentinelAuthLoginFlow`         | `onSuccess`, `onError`, `onForgotPassword`                    |
| `SentinelAuthRegisterFlow`      | `onSuccess`, `onError`                                        |
| `SentinelAuthPasswordResetFlow` | `onSuccess`, `onError`                                        |
| `SentinelAuthMfaSetup`          | `onSuccess` (shows its own "Set up authenticator app" button) |
| `SentinelAuthRecoveryCodes`     | `onRenewed` (shows nothing while two-factor is off)           |
| `SentinelAuthMfaDisable`        | `onSuccess`, `onError`                                        |
| `SentinelAuthLogoutButton`      | `label`, `onSuccess`, `onError`                               |

The login flow asks for a second factor when SentinelAuth's risk engine flags
the sign-in or the user has an authenticator app, and tells the user where the
code is ("we emailed you a code" or "open your authenticator app").

From version 0.5.0 `SentinelAuthMfaSetup` also shows recovery codes, and the
login flow takes one in place of a lost phone. For your own screens, see the
[SDK README](https://github.com/ar106000a/SentinelAuth/tree/main/sdk#two-factor-and-recovery-codes).

With Sign in with Google turned on in the dashboard, `SentinelAuthLoginFlow`
also shows "Continue with Google". Google returns the user to the same page,
where the component finishes the sign-in and calls `onSuccess` as usual (after
the MFA step, if the risk check asks for one).

With the bot check turned on in the dashboard, `SentinelAuthRegisterFlow` shows
Cloudflare Turnstile by itself (version 0.4.0 or later). For your own sign-up
form, and for sites with a Content Security Policy, see the
[SDK README](https://github.com/ar106000a/SentinelAuth/tree/main/sdk#bot-check-on-sign-ups).

## Theming

`appearance.variables` maps to the SDK's `--sentinel-*` CSS variables:

`fontFamily`, `primaryColor`, `primaryHoverColor`, `buttonTextColor`,
`textColor`, `mutedTextColor`, `borderColor`, `errorColor`, `successColor`,
`backgroundColor`, `inputBackground`, `borderRadius`, `spacing`, `padding`,
`maxWidth`, `qrSize`, `qrBackground`, `secretBackground`.

Set it on the provider for the whole app, or on a single component to
override. You can also set the CSS variables yourself on any ancestor.

## Server-side rendering

The components are Web Components and render on the client only: during
server rendering and the first client render they output nothing, then appear
once the browser has registered them (milliseconds from cache). Show a
skeleton if you need to reserve space (`RequireAuth`'s `fallback`, or
`status === "loading"`). Tested with `next dev`, `next build && next start`
and `output: "export"`.

## Sessions

One session per tenant per browser profile, shared by all tabs (by design):
signing out in one tab signs out every tab. See the SDK README for how the
refresh token is stored.

## License

MIT
