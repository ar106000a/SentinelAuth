# sentinelauth

SentinelAuth for your own backend in Python: check who is calling, manage your users,
score sign-ins and verify webhooks. With FastAPI, Flask and Django, for `def` and
`async def`, fully typed.

```bash
pip install sentinelauth
```

Python 3.10 or later.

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

```python
from typing import Annotated

from fastapi import Depends, FastAPI
from sentinelauth import SentinelAuth, Session
from sentinelauth.fastapi import require_auth  # or .flask, .django

app = FastAPI()
sentinel = SentinelAuth()
CurrentSession = Annotated[Session, Depends(require_auth(sentinel))]


@app.get("/me")
def me(auth: CurrentSession):
    return {"id": auth.user.id, "email": auth.user.email}
```

Anywhere else, `sentinel.authenticate(authorization_header)` gives the session or
`None`. Tokens are checked on your server with your app's public keys, without a
request to us each time. A blocked user's token stays valid until it expires, 15
minutes at most.

## Users, risk checks, webhooks

```python
ada = sentinel.users.find_by_email("ada@example.com")
if ada:
    sentinel.users.block(ada.id)

for user in sentinel.users.all():
    print(user.email)

# For apps that keep their own login. Never raises; None when we can't be reached.
risk = sentinel.risk.check(user_id=user_id, device_id=device_id, ip=ip)

# With the raw body, before any JSON parsing. Raises if it isn't ours.
event = sentinel.webhooks.verify(raw_body, request.headers)
```

In `async def` code, use `AsyncSentinelAuth`: the same methods, with `await`.

## More

- [This package](https://docs.sentinelauth.org/backend/python/)
- [Manage users](https://docs.sentinelauth.org/backend/users/)
- [Risk check](https://docs.sentinelauth.org/guides/risk-check/)
- [Webhooks](https://docs.sentinelauth.org/guides/webhooks/)
- [Every endpoint](https://docs.sentinelauth.org/api/)

## License

MIT
