"""Django: who is calling, as a decorator."""

from __future__ import annotations

import asyncio
import inspect
from collections.abc import Callable
from functools import wraps
from typing import Any

from django.http import HttpRequest, HttpResponse, JsonResponse

from . import AsyncSentinelAuth, SentinelAuth


def require_auth(
    sentinel: SentinelAuth | AsyncSentinelAuth,
) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Sets `request.auth` to the Session, or answers 401. Django's own
    `request.user` stays as it is."""

    def decorate(view: Callable[..., Any]) -> Callable[..., Any]:
        if inspect.iscoroutinefunction(view):

            @wraps(view)
            async def checked_async(request: HttpRequest, *args: Any, **kwargs: Any) -> Any:
                header = request.headers.get("Authorization")
                if isinstance(sentinel, AsyncSentinelAuth):
                    request.auth = await sentinel.authenticate(header)
                else:  # it may have to load the keys
                    request.auth = await asyncio.to_thread(sentinel.authenticate, header)
                return _refused() if request.auth is None else await view(request, *args, **kwargs)

            return checked_async

        if isinstance(sentinel, AsyncSentinelAuth):
            raise TypeError("AsyncSentinelAuth() needs an `async def` view. Use SentinelAuth().")
        waiting = sentinel

        @wraps(view)
        def checked(request: HttpRequest, *args: Any, **kwargs: Any) -> Any:
            request.auth = waiting.authenticate(request.headers.get("Authorization"))
            return _refused() if request.auth is None else view(request, *args, **kwargs)

        return checked

    return decorate


def _refused() -> HttpResponse:
    answer: HttpResponse = JsonResponse({"error": "Sign in first"}, status=401)
    answer["WWW-Authenticate"] = "Bearer"
    return answer
