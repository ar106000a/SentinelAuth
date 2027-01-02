"""Checks access tokens with the app's public keys.

The key set belongs to one app, so other apps' tokens don't pass.
"""

from __future__ import annotations

import asyncio
import re
import threading
from datetime import datetime, timezone
from time import monotonic
from typing import Any

import httpx
import jwt

from .errors import SentinelAuthConfigError, SentinelAuthError
from .models import Session, SessionUser

MAX_AGE = 600
"""How long keys count, in seconds. After that, a key you rolled is refused."""
COOLDOWN = 30
"""Seconds between two loads for a key ID we don't know: anyone can invent those."""
TIMEOUT = 5


class _Keys:
    """The keys we have, and when to load them again."""

    def __init__(self, url: str | None) -> None:
        self._url = (url or "").strip()
        self._keys: dict[str, jwt.PyJWK] = {}
        self._loaded_at: float | None = None
        self._failures = 0

    @property
    def url(self) -> str:
        if not re.match(r"https?://[^/\s]", self._url):
            raise SentinelAuthConfigError(
                "SentinelAuth: SENTINEL_JWKS_URL is missing or not an address. Copy it "
                "from API keys in the dashboard, or pass jwks_url."
            )
        return self._url

    def must_load(self, kid: str) -> bool:
        if self._loaded_at is None:
            return True
        age = monotonic() - self._loaded_at
        return age > (MAX_AGE if kid in self._keys else COOLDOWN)

    def take(self, answer: httpx.Response) -> None:
        keys = {}
        for jwk in answer.raise_for_status().json()["keys"]:
            if jwk.get("kty") == "RSA" and jwk.get("kid"):
                keys[jwk["kid"]] = jwt.PyJWK(jwk, "RS256")
        self._keys, self._loaded_at = keys, monotonic()

    def failed(self, error: Exception) -> SentinelAuthError:
        self._failures += 1
        failure = _no_keys()
        failure.__cause__ = error
        return failure

    def session(self, token: str, kid: str) -> Session | None:
        key = self._keys.get(kid)
        if key is None:
            return None
        try:
            claims = jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                issuer="sentinelauth",
                leeway=5,
                # Not "iat": our clock may be ahead of yours.
                options={"require": ["sub", "exp"], "verify_aud": False, "verify_iat": False},
            )
        except jwt.PyJWTError:
            return None
        return Session(
            user=SessionUser(
                id=claims["sub"],
                email=str(claims.get("email")),
                is_verified=claims.get("isVerified") is True,
            ),
            session_id=str(claims.get("sessionId")),
            token=token,
            expires_at=datetime.fromtimestamp(claims["exp"], timezone.utc),
        )


class TokenReader(_Keys):
    def __init__(self, url: str | None, client: httpx.Client) -> None:
        super().__init__(url)
        self._client = client
        self._lock = threading.Lock()

    def read(self, token: str) -> Session | None:
        url = self.url
        kid = _key_id(token)
        if kid is None:
            return None
        if self.must_load(kid):
            failures = self._failures
            with self._lock:
                if self._failures != failures:  # it failed while we waited
                    raise _no_keys()
                if self.must_load(kid):
                    try:
                        self.take(self._client.get(url, timeout=TIMEOUT))
                    except Exception as error:
                        raise self.failed(error) from error
        return self.session(token, kid)


class AsyncTokenReader(_Keys):
    def __init__(self, url: str | None, client: httpx.AsyncClient) -> None:
        super().__init__(url)
        self._client = client
        self._lock = asyncio.Lock()

    async def read(self, token: str) -> Session | None:
        url = self.url
        kid = _key_id(token)
        if kid is None:
            return None
        if self.must_load(kid):
            failures = self._failures
            async with self._lock:
                if self._failures != failures:  # it failed while we waited
                    raise _no_keys()
                if self.must_load(kid):
                    try:
                        self.take(await self._client.get(url, timeout=TIMEOUT))
                    except Exception as error:
                        raise self.failed(error) from error
        return self.session(token, kid)


def _no_keys() -> SentinelAuthError:
    return SentinelAuthError(
        "SentinelAuth: couldn't load the keys that access tokens are checked with.",
        0,
        "NO_KEYS",
    )


def _key_id(token: str) -> str | None:
    """Which key the token names, if it looks like one of our tokens."""
    try:
        header: dict[str, Any] = jwt.get_unverified_header(token)
    except (jwt.PyJWTError, ValueError):
        return None
    kid = header.get("kid")
    return kid if header.get("alg") == "RS256" and isinstance(kid, str) else None


def bearer_token(authorization: str | None) -> str | None:
    found = re.fullmatch(r"(?i)bearer +(\S+)", authorization or "")
    return found[1] if found else None
