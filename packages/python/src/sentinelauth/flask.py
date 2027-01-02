"""Flask: who is calling, as a decorator."""

from __future__ import annotations

from collections.abc import Callable
from functools import wraps
from typing import Any

from flask import current_app, g, request

from . import SentinelAuth


def require_auth(sentinel: SentinelAuth) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Sets `g.auth` to the Session, or answers 401. Goes below the route."""
    if not isinstance(sentinel, SentinelAuth):
        raise TypeError("Flask needs SentinelAuth(), not AsyncSentinelAuth().")

    def decorate(view: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(view)
        def checked(*args: Any, **kwargs: Any) -> Any:
            g.auth = sentinel.authenticate(request.headers.get("Authorization"))
            if g.auth is None:
                return {"error": "Sign in first"}, 401, {"WWW-Authenticate": "Bearer"}
            return current_app.ensure_sync(view)(*args, **kwargs)

        return checked

    return decorate
