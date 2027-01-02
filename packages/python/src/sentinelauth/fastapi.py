"""FastAPI: who is calling, as a dependency."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated, Any

from fastapi import HTTPException, Request, Security
from fastapi.security import HTTPBearer

from . import AsyncSentinelAuth, SentinelAuth, Session

# Only so that FastAPI's own docs page offers a field for the token.
_Described = Annotated[Any, Security(HTTPBearer(scheme_name="SentinelAuth", auto_error=False))]


def require_auth(sentinel: SentinelAuth | AsyncSentinelAuth) -> Callable[..., Any]:
    """A dependency that gives the Session, or answers 401:

    `CurrentSession = Annotated[Session, Depends(require_auth(sentinel))]`
    """
    if isinstance(sentinel, AsyncSentinelAuth):
        waiting = sentinel

        async def current_async(request: Request, _: _Described) -> Session:
            return _or_401(await waiting.authenticate(request.headers.get("authorization")))

        return current_async

    def current(request: Request, _: _Described) -> Session:
        return _or_401(sentinel.authenticate(request.headers.get("authorization")))

    return current


def _or_401(session: Session | None) -> Session:
    if session is None:
        raise HTTPException(401, "Sign in first", {"WWW-Authenticate": "Bearer"})
    return session
