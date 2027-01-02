from __future__ import annotations

import logging
import os
from collections.abc import Callable, Iterator, Sequence
from typing import Any

import httpx

from . import _calls as calls
from ._http import Call, Http
from ._tokens import TokenReader, bearer_token
from ._webhooks import Webhooks
from .models import RiskCheck, Session, User, UserPage, UserSession, read

logger = logging.getLogger("sentinelauth")


def log_risk_error(error: Exception) -> None:
    logger.error("SentinelAuth risk check failed: %s", error)


class SentinelAuth:
    """Make one when your server starts and share it, also between threads.

    Each setting can come from the environment instead: SENTINEL_SECRET_KEY,
    SENTINEL_JWKS_URL, SENTINEL_WEBHOOK_SECRET and SENTINEL_API_URL.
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
        http_client: httpx.Client | None = None,
    ) -> None:
        """
        :param secret_key: `sk_…`, for users and the risk check.
        :param jwks_url: for access tokens, from the dashboard.
        :param webhook_secret: `whsec_…`. Two while you replace one by another.
        :param timeout: seconds to wait for an answer about users.
        :param on_risk_error: hears of failed risk checks. Default: the log.
        :param http_client: your own, for proxies. You close it.
        """
        self._own = httpx.Client() if http_client is None else None
        client = http_client or self._own
        assert client is not None
        http = Http(client, *api_settings(api_url, secret_key, timeout))
        self._tokens = TokenReader(setting(jwks_url, "JWKS_URL"), client)
        self.users = Users(http)
        self.risk = Risk(http, on_risk_error)
        self.webhooks = Webhooks(setting(webhook_secret, "WEBHOOK_SECRET"))

    def verify_token(self, token: str) -> Session | None:
        """None for a token that is expired, changed or not from this app."""
        return self._tokens.read(token)

    def authenticate(self, authorization: str | None) -> Session | None:
        """Who sent this request, by its `Authorization: Bearer …` header, or None."""
        token = bearer_token(authorization)
        return self.verify_token(token) if token else None

    def close(self) -> None:
        if self._own:
            self._own.close()

    def __enter__(self) -> SentinelAuth:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()


class Users:
    def __init__(self, http: Http) -> None:
        self._send = http.send

    def list(
        self, *, email: str | None = None, limit: int | None = None, cursor: str | None = None
    ) -> UserPage:
        """One page, newest first: 20 users, or up to 100 with `limit`."""
        return page(self._send(calls.users(email, limit, cursor)))

    def all(self, *, limit: int = 100) -> Iterator[User]:
        """All users, newest first, page by page as you go."""
        cursor: str | None = None
        while True:
            found = self.list(limit=limit, cursor=cursor)
            yield from found.users
            cursor = found.next_cursor
            if not cursor:
                return

    def find_by_email(self, email: str) -> User | None:
        return next(iter(self.list(email=email, limit=1).users), None)

    def get(self, user_id: str) -> User:
        return read(User, self._send(calls.user("GET", user_id)))

    def delete(self, user_id: str) -> None:
        """Deletes the user and their personal data for good."""
        self._send(calls.user("DELETE", user_id))

    def block(self, user_id: str) -> User:
        """Ends their sessions and keeps them out. Access tokens that you check
        yourself stay valid until they expire, 15 minutes at most."""
        return read(User, self._send(calls.user("POST", user_id, "/block")))

    def unblock(self, user_id: str) -> User:
        return read(User, self._send(calls.user("POST", user_id, "/unblock")))

    def list_sessions(self, user_id: str) -> Sequence[UserSession]:
        """Where the user is signed in."""
        answer = self._send(calls.user("GET", user_id, "/sessions"))
        return [read(UserSession, one) for one in answer["sessions"]]

    def end_session(self, user_id: str, session_id: str) -> None:
        self._send(calls.session(user_id, session_id))

    def end_all_sessions(self, user_id: str) -> int:
        """Signs the user out everywhere. Returns how many sessions ended."""
        return int(self._send(calls.user("DELETE", user_id, "/sessions"))["ended"])


class Risk:
    """For apps with a login of their own. Checks and reports never raise: when
    something fails, `on_risk_error` hears of it and your sign-in goes on."""

    def __init__(self, http: Http, on_error: Callable[[Exception], object]) -> None:
        self._send = http.send
        self._on_error = on_error

    def check(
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
        answer = self._quietly(call)
        return read(RiskCheck, answer) if answer else None

    def report_outcome(self, check_id: str | None, outcome: calls.RiskOutcome) -> None:
        """How a sign-in ended. Does nothing without an ID."""
        if check_id:
            self._quietly(calls.risk_outcome(check_id, outcome))

    def report_failure(self, user_id: str | int) -> None:
        """A wrong password."""
        self._quietly(calls.risk_failure(user_id))

    def delete_user(self, user_id: str | int) -> None:
        """Forgets a user you deleted. This one raises, so that you can try again."""
        self._send(calls.risk_forget(user_id))

    def _quietly(self, call: Call) -> Any:
        try:
            return self._send(call)
        except Exception as error:
            self._on_error(error)
            return None


def setting(given: Any, name: str) -> Any:
    return os.environ.get(f"SENTINEL_{name}") if given is None else given


def api_settings(api_url: str | None, secret_key: str | None, timeout: float) -> tuple[Any, ...]:
    return (
        setting(api_url, "API_URL") or "https://api.sentinelauth.org",
        setting(secret_key, "SECRET_KEY"),
        timeout,
    )


def page(answer: dict[str, Any]) -> UserPage:
    return UserPage([read(User, one) for one in answer["users"]], answer["nextCursor"])
