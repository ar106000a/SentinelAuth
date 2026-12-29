# @sentinelauth/nextjs

Keeps SentinelAuth sessions on your own Next.js server, in HttpOnly cookies on
your own domain. Page scripts can't read the refresh token, and server
components, route handlers and server actions can ask who is signed in. Needs no
custom domain and works on every plan.

Next.js 15 or 16 with the App Router. The sign-in pages stay the ones of
[`@sentinelauth/react`](https://www.npmjs.com/package/@sentinelauth/react).

## Set up

```bash
npm install @sentinelauth/nextjs @sentinelauth/react
```

**1. Settings.** All four are in your SentinelAuth dashboard under API keys. The
secret key is for the server only: never give its name the `NEXT_PUBLIC_` prefix.

```bash
# .env.local
NEXT_PUBLIC_SENTINEL_API_URL=https://api.sentinelauth.org
NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=pk_your_key
SENTINEL_JWKS_URL=https://api.sentinelauth.org/tenants/your-tenant-id/.well-known/jwks.json
SENTINEL_SECRET_KEY=sk_your_key
```

**2. The route.** It has to be at this path.

```ts
// app/api/auth/[...sentinel]/route.ts
export { GET, POST } from "@sentinelauth/nextjs";
```

**3. The proxy.** It renews sessions.

```ts
// proxy.ts, next to app/. On Next.js 15: middleware.ts, and "export const middleware".
import { sentinelProxy } from "@sentinelauth/nextjs";

export const proxy = sentinelProxy();

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico).*)"],
};
```

**4. The provider.** Import it from `@sentinelauth/nextjs/client`; its props are
the same. Everything else still comes from `@sentinelauth/react`.

```tsx
// app/layout.tsx
import { SentinelAuthProvider } from "@sentinelauth/nextjs/client";
```

**5. Ask who is signed in.**

```tsx
// app/dashboard/page.tsx
import { auth } from "@sentinelauth/nextjs";
import { redirect } from "next/navigation";

export default async function Dashboard() {
  const session = await auth();
  if (!session) redirect("/login");
  return <p>Signed in as {session.user.email}</p>;
}
```

**6. Let the sign-in page ask the server too.** If it went by `useAuth()`, the two
could disagree and send people back and forth.

```tsx
// app/login/page.tsx
export default async function LoginPage() {
  if (await auth()) redirect("/dashboard");
  return <LoginForm />; // a client component with <SentinelAuthLoginFlow onSuccess={…} />
}
```

`auth()` returns `null` or `{ user: { id, email, isVerified }, sessionId, token,
expiresAt }`. Send `token` to other backends of yours. The
[example app](https://github.com/ar106000a/SentinelAuth/tree/main/packages/nextjs/example)
has all the pages.

## In production: say where the visitor's address is

SentinelAuth weighs each sign-in by the visitor's address, and limits password
guessing by it. Your server makes the calls now, so it has to pass that address
on, and only you know which header in front of your server can be trusted. On
Vercel this works by itself. Elsewhere set `SENTINEL_VISITOR_IP`:

| Your server is                              | `SENTINEL_VISITOR_IP`                                     |
| ------------------------------------------- | --------------------------------------------------------- |
| behind Cloudflare, and reachable only by it | `cf-connecting-ip`                                        |
| behind one nginx or load balancer           | `1` (the number of proxies that add to `X-Forwarded-For`) |
| behind hosting that writes its own header   | the name of that header                                   |
| reached by visitors directly                | `none`: the address isn't used                            |

Until it is set, sign-in answers with an error that names the setting. Pages keep
working. In development you don't need it.

## Your own code in the proxy

```ts
export const proxy = sentinelProxy((request, session) => {
  if (!session && request.nextUrl.pathname.startsWith("/dashboard")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
});
```

That is a convenience. Check `auth()` in the page or handler that shows the data:
a changed `matcher` must not open it.

## Good to know

- **Cookies:** `__Host-sentinel_session` (refresh token) and
  `__Host-sentinel_token` (access token) are HttpOnly, Secure and SameSite=Lax. In
  development they have neither the prefix nor Secure. `sentinel_signed_in` is
  readable and only says that there is a session.
- **What scripts can still do:** `useAuth().getToken()` gives the page an access
  token, valid for 15 minutes at most. A script injected into your page can use
  the session while the page is open. It can't take the session with it.
- **Signing out elsewhere:** `auth()` checks the token without a call to our API.
  A session ended on another device counts until its access token expires, 15
  minutes at most.
- **Renewed pages aren't cached:** when the proxy renews a session, it answers
  with `Cache-Control: private, no-store`. If your CDN caches HTML regardless of
  that header, exclude pages that signed-in people see.
- **HTTPS:** in production browsers only keep the cookies over HTTPS (and on
  `localhost`).
- **Moving from `@sentinelauth/react` alone:** people sign in once more. Refresh
  tokens left in their browser's storage are deleted.
- **Not supported:** the Pages Router, `basePath`, and `output: "export"`.
- **A custom auth domain** isn't needed with this package. If you have one, keep
  `NEXT_PUBLIC_SENTINEL_API_URL` at `https://api.sentinelauth.org`.
