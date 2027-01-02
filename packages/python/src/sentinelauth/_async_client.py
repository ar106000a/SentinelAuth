from __future__ import annotations

from collections.abc import AsyncIterator, Callable, Sequence
from typing import Any

import httpx

from . import _calls as calls
from ._client import api_settings, log_risk_error, page, setting
from ._http import AsyncHttp, Call
from ._tokens import AsyncTokenReader, bearer_token
from ._webhooks import Webhooks
from .models import RiskCheck, Session, User, UserPage, UserSession, read


class AsyncSentinelAuth:
    """SentinelAuth for `async def`: the same settings and methods, with `await`.

    Make one when your server starts and share it within its event loop.
    """

    def __init__(
        self,
        *,
        secret_key: str | None = None,
        jwks_url: str | None = None,
        webhook_secret: str | Sequence[str] | None = None,
        api_url: str | None = None,
        timeout: float = 10,
        on_risk_error: Callable[[Exception], object] = log_risk_error,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._own = httpx.AsyncClient() if http_client is None else None
        client = http_client or self._own
        assert client is not None
        http = AsyncHttp(client, *api_settings(api_url, secret_key, timeout))
        self._tokens = AsyncTokenReader(setting(jwks_url, "JWKS_URL"), client)
        self.users = AsyncUsers(http)
        self.risk = AsyncRisk(http, on_risk_error)
        self.webhooks = Webhooks(setting(webhook_secret, "WEBHOOK_SECRET"))
        """Needs no `await`: it only calculates."""

    async def verify_token(self, token: str) -> Session | None:
        """None for a token that is expired, changed or not from this app."""
        return await self._tokens.read(token)

    async def authenticate(self, authorization: str | None) -> Session | None:
        """Who sent this request, by its `Authorization: Bearer …` header, or None."""
        token = bearer_token(authorization)
        return await self.verify_token(token) if token else None

    async def close(self) -> None:
        if self._own:
            await self._own.aclose()

    async def __aenter__(self) -> AsyncSentinelAuth:
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.close()


class AsyncUsers:
    def __init__(self, http: AsyncHttp) -> None:
        self._send = http.send

    async def list(
        self, *, email: str | None = None, limit: int | None = None, cursor: str | None = None
    ) -> UserPage:
        """One page, newest first: 20 users, or up to 100 with `limit`."""
        return page(await self._send(calls.users(email, limit, cursor)))

    async def all(self, *, limit: int = 100) -> AsyncIterator[User]:
        """All users, newest first, page by page as you go."""
        cursor: str | None = None
        while True:
            found = await self.list(limit=limit, cursor=cursor)
            for user in found.users:
                yield user
            cursor = found.next_cursor
            if not cursor:
                return

    async def find_by_email(self, email: str) -> User | None:
        return next(iter((await self.list(email=email, limit=1)).users), None)

    async def get(self, user_id: str) -> User:
        return read(User, await self._send(calls.user("GET", user_id)))

    async def delete(self, user_id: str) -> None:
        """Deletes the user and their personal data for good."""
        await self._send(calls.user("DELETE", user_id))

    async def block(self, user_id: str) -> User:
        """Ends their sessions and keeps them out. Access tokens that you check
        yourself stay valid until they expire, 15 minutes at most."""
        return read(User, await self._send(calls.user("POST", user_id, "/block")))

    async def unblock(self, user_id: str) -> User:
        return read(User, await self._send(calls.user("POST", user_id, "/unblock")))

    async def list_sessions(self, user_id: str) -> Sequence[UserSession]:
        """Where the user is signed in."""
        answer = await self._send(calls.user("GET", user_id, "/sessions"))
        return [read(UserSession, one) for one in answer["sessions"]]

    async def end_session(self, user_id: str, session_id: str) -> None:
        await self._send(calls.session(user_id, session_id))

    async def end_all_sessions(self, user_id: str) -> int:
        """Signs the user out everywhere. Returns how many sessions ended."""
        answer = await self._send(calls.user("DELETE", user_id, "/sessions"))
        return int(answer["ended"])


class AsyncRisk:
    """For apps with a login of their own. Checks and reports never raise: when
    something fails, `on_risk_error` hears of it and your sign-in goes on."""

    def __init__(self, http: AsyncHttp, on_error: Callable[[Exception], object]) -> None:
        self._send = http.send
        self._on_error = on_error

    async def check(
        self,
        *,
        user_id: str | int,
        device_id: str,
        ip: str,
        user_agent: str | None = None,
        completed: bool | None = None,
        idempotency_key: str | None = None,
    ) -> RiskCheck | None:
        """After the password check. None when there is no answer.

        :param user_id: your own ID for the user. No email address.
        :param device_id: a random ID that your server keeps in an HttpOnly cookie.
        :param ip: the visitor's address, not your proxy's.
        :param completed: True when this sign-in goes through whatever we answer.
        """
        call = calls.risk_check(user_id, device_id, ip, user_agent, completed, idempotency_key)
        answer = await self._quietly(call)
        return read(RiskCheck, answer) if answer else None

    async def report_outcome(self, check_id: str | None, outcome: calls.RiskOutcome) -> None:
        """How a sign-in ended. Does nothing without an ID."""
        if check_id:
            await self._quietly(calls.risk_outcome(check_id, outcome))

    async def report_failure(self, user_id: str | int) -> None:
        """A wrong password."""
        await self._quietly(calls.risk_failure(user_id))

    async def delete_user(self, user_id: str | int) -> None:
        """Forgets a user you deleted. This one raises, so that you can try again."""
        await self._send(calls.risk_forget(user_id))

    async def _quietly(self, call: Call) -> Any:
        try:
            return await self._send(call)
        except Exception as error:
            self._on_error(error)
            return None
