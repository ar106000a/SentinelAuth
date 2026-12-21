# Ledgerline: SentinelAuth reference app

Ledgerline is a small, fictional invoicing app for freelancers and studios. It shows
what a real product looks like with SentinelAuth handling every part of
authentication, styled to match the product's own brand.

| Route                 | What it shows                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| `/`                   | Marketing site. The header switches to "Open dashboard" when a session is restored.            |
| `/register`           | `<SentinelAuthRegisterFlow>`: sign-up and the emailed one-time code                            |
| `/login`              | `<SentinelAuthLoginFlow>`: sign-in, plus the 2FA challenge when the user has it on             |
| `/forgot-password`    | `<SentinelAuthPasswordResetFlow>`                                                              |
| `/dashboard`          | Signed-in app: overview, invoices, clients                                                     |
| `/dashboard/settings` | `<SentinelAuthMfaSetup>`, `<SentinelAuthMfaDisable>`, live session and token-transport details |

## Running it

1. Run the stack and create demo accounts: see [docs/viva.md](../docs/viva.md)
   (`./scripts/setup-local.sh` writes this app's `.env.local` for you).
2. Or configure it by hand: copy `.env.example` to `.env.local` and set

   ```bash
   NEXT_PUBLIC_SENTINEL_API_URL=http://localhost:3000
   NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=<your tenant's publishable key, pk_…>
   ```

3. `pnpm --filter reference-app dev`, then open http://localhost:3002.

## The whole integration

Ledgerline depends only on `@sentinelauth/react`. Everything auth-related is
these few pieces:

**Provider and theme** ([`app/providers.tsx`](app/providers.tsx)): one
`appearance` object restyles every SentinelAuth component to the brand.

```tsx
<SentinelAuthProvider
  apiUrl={process.env.NEXT_PUBLIC_SENTINEL_API_URL}
  publishableKey={process.env.NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY}
  appearance={{ variables: { primaryColor: "#0f766e", borderRadius: "10px", /* … */ } }}
>
```

**Sign-in** ([`app/login/page.tsx`](app/login/page.tsx)):

```tsx
<SentinelAuthLoginFlow
  onSuccess={() => router.replace("/dashboard")}
  onForgotPassword={() => router.push("/forgot-password")}
/>
```

**Protected area** ([`app/dashboard/layout.tsx`](app/dashboard/layout.tsx)):
`<RequireAuth>` shows "Restoring your session…" while the SDK silently restores
the session, then renders the dashboard or redirects to `/login`. It also
reacts when the session ends while the page is open (sign-out in another tab,
expiry). This guard is UX: a real backend must verify the access token on
every request.

**The user** (any page): `const { user } = useAuth();`

**Settings** ([`app/dashboard/settings/page.tsx`](app/dashboard/settings/page.tsx)):
`<SentinelAuthMfaSetup>`, `<SentinelAuthMfaDisable>`, and the session card
(token expiry, refresh-token storage, manual renew) built on
`useSentinelAuth()`.

Invoices and clients are demo data stored per user in `localStorage`
([`app/lib/store.ts`](app/lib/store.ts)), so the app runs with only the
SentinelAuth API. In a real product they'd come from your own API.
