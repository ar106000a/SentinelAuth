"""An app's signing key, a server that publishes it, and both clients."""

from __future__ import annotations

import asyncio
import inspect
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from sentinelauth import AsyncSentinelAuth, SentinelAuth


class SigningKey:
    def __init__(self, kid: str) -> None:
        self.kid = kid
        self.private = rsa.generate_private_key(65537, 2048)
        self.jwk = {
            **jwt.algorithms.RSAAlgorithm.to_jwk(self.private.public_key(), as_dict=True),
            "kid": kid,
            "alg": "RS256",
            "use": "sig",
        }

    def token(self, seconds_left: float = 900, leave_out: str = "", **claims: Any) -> str:
        """An access token as the API makes them."""
        payload = {
            "sub": "u-1",
            "iss": "sentinelauth",
            "exp": int(time.time() + seconds_left),
            "tenantId": "t-1",
            "email": "ada@example.com",
            "isVerified": True,
            "sessionId": "s-1",
            **claims,
        }
        payload.pop(leave_out, None)
        return jwt.encode(payload, self.private, "RS256", {"kid": self.kid})


class KeyServer:
    def __init__(self, *keys: SigningKey) -> None:
        self.keys = list(keys)
        self.status = 200
        self.requests = 0
        self.delay = 0.0
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                outer.requests += 1
                time.sleep(outer.delay)
                self.send_response(outer.status)
                self.end_headers()
                self.wfile.write(json.dumps({"keys": [k.jwk for k in outer.keys]}).encode())

            def log_message(self, *_: Any) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/jwks.json"
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()


@pytest.fixture(scope="session")
def mine() -> SigningKey:
    return SigningKey("a")


@pytest.fixture(scope="session")
def other() -> SigningKey:
    return SigningKey("b")


@pytest.fixture
def keys(mine: SigningKey):
    server = KeyServer(mine)
    yield server
    server.server.shutdown()
    server.server.server_close()


@pytest.fixture(autouse=True)
def no_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("SECRET_KEY", "JWKS_URL", "WEBHOOK_SECRET", "API_URL"):
        monkeypatch.delenv(f"SENTINEL_{name}", raising=False)


class Waited:
    """An AsyncSentinelAuth that the same tests can use without `await`."""

    def __init__(self, target: Any, loop: asyncio.AbstractEventLoop) -> None:
        self._target, self._loop = target, loop

    def __getattr__(self, name: str) -> Any:
        value = getattr(self._target, name)
        if not callable(value):
            return Waited(value, self._loop)

        def call(*args: Any, **kwargs: Any) -> Any:
            result = value(*args, **kwargs)
            if inspect.isasyncgen(result):

                async def collect() -> list[Any]:
                    return [item async for item in result]

                return iter(self._loop.run_until_complete(collect()))
            if inspect.isawaitable(result):
                return self._loop.run_until_complete(result)
            return result

        return call


@pytest.fixture(params=["sync", "async"])
def make(request: pytest.FixtureRequest):
    """Makes either client, so that every test holds for both."""
    if request.param == "sync":
        yield SentinelAuth
        return
    loop = asyncio.new_event_loop()
    yield lambda **options: Waited(AsyncSentinelAuth(**options), loop)
    loop.close()
