# @sentinelauth/node

SentinelAuth for your own backend: check who is calling, manage your users, score
sign-ins and verify webhooks. Middleware for Express, Fastify and Hono, and
TypeScript types.

```bash
npm install @sentinelauth/node
```

Node 20 or later. Works with `import` and `require`.

## Settings

```bash
SENTINEL_JWKS_URL=https://api.sentinelauth.org/tenants/your-tenant-id/.well-known/jwks.json
SENTINEL_SECRET_KEY=sk_your_key
SENTINEL_WEBHOOK_SECRET=whsec_your_secret
```

They are in your SentinelAuth dashboard. You need only those you use: the JWKS URL
for tokens, the secret key for users and risk checks, the webhook secret for
webhooks. The secret key can read and delete all your users: keep it on the server.

## Who is calling

```js
import { SentinelAuth } from "@sentinelauth/node";
import { requireAuth } from "@sentinelauth/node/express"; // or /fastify, /hono
import express from "express";

const sentinel = new SentinelAuth();
const app = express();

app.get("/me", requireAuth(sentinel), (req, res) => {
  res.json({ id: req.auth.user.id, email: req.auth.user.email });
});
```

Anywhere else, `await sentinel.authenticate(request)` gives the session or `null`.
Tokens are checked on your server with your app's public keys, without a request to
us each time. A blocked user's token stays valid until it expires, 15 minutes at
most.

## Users, risk checks, webhooks

```js
const ada = await sentinel.users.findByEmail("ada@example.com");
if (ada) await sentinel.users.block(ada.id);

for await (const user of sentinel.users.all()) console.log(user.email);

// For apps that keep their own login. Never throws; null when we can't be reached.
const risk = await sentinel.risk.check({ userId, deviceId, ip });

// With the raw body, before any JSON parsing. Throws if it isn't ours.
const event = sentinel.webhooks.verify(rawBody, request.headers);
```

## More

- [This package](https://docs.sentinelauth.org/backend/node/), with NestJS and Next.js
- [Manage users](https://docs.sentinelauth.org/backend/users/)
- [Risk check](https://docs.sentinelauth.org/guides/risk-check/)
- [Webhooks](https://docs.sentinelauth.org/guides/webhooks/)
- [Every endpoint](https://docs.sentinelauth.org/api/)

## License

MIT
