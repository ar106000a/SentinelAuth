# Ledgerline: SentinelAuth reference app

Ledgerline is a small, fictional invoicing app for freelancers and studios. It shows
what a real product looks like with SentinelAuth handling every part of
authentication, styled to match the product's own brand.

| Route | What it shows |
| --- | --- |
| `/` | Marketing site. The header switches to "Open dashboard" when a session is restored. |
| `/register` | `<SentinelAuthRegisterFlow>`: sign-up and the emailed one-time code |
| `/login` | `<SentinelAuthLoginFlow>`: sign-in, plus the 2FA challenge when the user has it on |
| `/forgot-password` | `<SentinelAuthPasswordResetFlow>` |
| `/dashboard` | Signed-in app: overview, invoices, clients |
| `/dashboard/settings` | `<SentinelAuthMfaSetup>`, `<SentinelAuthMfaDisable>`, live session and token-transport details |

## Running it

1. Start the SentinelAuth API and create a tenant (see the repo root README).
2. Point the app at it. The defaults match the local `*.sentinel.test` setup:

   ```bash
   NEXT_PUBLIC_SENTINEL_API_URL=http://api.sentinel.test:3000
   NEXT_PUBLIC_SENTINEL_API_KEY=<your tenant API key>
   ```

3. `pnpm --filter reference-app dev -p 3002`, then open http://localhost:3002
   (or `app.sentinel.test` if you use the custom-domain setup).

## Theming SentinelAuth components

SentinelAuth's components are Web Components with Shadow DOM, so app CSS can't
reach inside them. CSS custom properties do inherit through the shadow boundary,
and every component reads a set of `--sentinel-*` variables. Ledgerline sets them
once in [`app/globals.css`](app/globals.css):

```css
.sentinel-theme {
  --sentinel-font-family: var(--font-geist-sans), system-ui, sans-serif;
  --sentinel-primary-color: var(--brand);
  --sentinel-primary-hover-color: var(--brand-strong);
  --sentinel-border-radius: 10px;
  --sentinel-background-color: transparent; /* the page provides the card */
  --sentinel-padding: 0;
  --sentinel-max-width: 100%;
  /* … */
}
```

Then wraps any SentinelAuth component in an element with that class:

```tsx
<div className="sentinel-theme">
  <SentinelAuthLoginFlow onSuccess={() => router.replace("/dashboard")} />
</div>
```

Available variables: `font-family`, `primary-color`, `primary-hover-color`,
`button-text-color`, `text-color`, `muted-text-color`, `border-color`,
`error-color`, `success-color`, `background-color`, `input-background`,
`border-radius`, `spacing`, `padding`, `max-width`, `qr-size`, `qr-background`,
`secret-background` (each prefixed `--sentinel-`). A scoped override
(`.sentinel-theme-quiet`) restyles just the sidebar's sign-out button.

## How the session works

[`app/lib/session.tsx`](app/lib/session.tsx) wraps the SDK:

- `sdk.ready` resolves once the SDK has silently restored any existing session.
  Until then the dashboard shows "Restoring your session…".
- The signed-in user comes from the access token's claims (`sub`, `email`,
  `isVerified`), decoded for display only. **Your backend must verify the
  token** against the tenant's public key; the client-side route guard in
  [`app/dashboard/layout.tsx`](app/dashboard/layout.tsx) is for UX, not access control.
- The SDK's `session-expired` and `signed-out` events send every open tab back
  to `/login` with a notice.
- The login form's "Forgot password?" link fires a
  `sentinel-forgot-password-requested` DOM event; the app listens for it and
  routes to `/forgot-password`.

Invoices and clients are demo data stored per user in `localStorage`
([`app/lib/store.ts`](app/lib/store.ts)), so the app runs with only the
SentinelAuth API. In a real product they'd come from your own API.
