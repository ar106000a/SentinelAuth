from flask import Flask, g
from sentinelauth import SentinelAuth
from sentinelauth.flask import require_auth

app = Flask(__name__)
sentinel = SentinelAuth()  # one for the whole server


@app.get("/me")
@require_auth(sentinel)  # below the route
def me():
    return {"id": g.auth.user.id, "email": g.auth.user.email}
