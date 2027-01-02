from functools import wraps

from flask import Flask, g, jsonify, request

from sentinel_auth import read_token

app = Flask(__name__)


def sign_in_required(view):
    @wraps(view)
    def checked(*args, **kwargs):
        g.user = read_token(request.headers.get("Authorization"))
        if g.user is None:
            return jsonify(error="Sign in first"), 401
        return view(*args, **kwargs)

    return checked


@app.get("/me")
@sign_in_required
def me():
    return jsonify(id=g.user["sub"], email=g.user["email"])
