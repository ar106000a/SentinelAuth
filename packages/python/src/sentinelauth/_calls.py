"""The requests behind each method, shared by both clients."""

from __future__ import annotations

import re
import uuid
from typing import Any, Literal
from urllib.parse import quote

from ._http import Call
from .errors import SentinelAuthError

RiskOutcome = Literal["completed", "challenge_passed", "challenge_failed", "account_takeover"]

RISK_TIMEOUT = 2
"""Seconds. People are waiting to get in."""

_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)


def _known(what: str, value: str) -> str:
    """What isn't an ID belongs to nobody, and must not get into an address."""
    if not _ID.fullmatch(str(value)):
        raise SentinelAuthError(f"{what} not found", 404, "NOT_FOUND")
    return str(value)


def user(method: str, user_id: str, action: str = "") -> Call:
    path = f"/api/users/{_known('User', user_id)}{action}"
    return Call(method, path, repeatable=method == "GET")


def users(email: str | None, limit: int | None, cursor: str | None) -> Call:
    query = {"email": email, "limit": limit, "cursor": cursor}
    return Call("GET", "/api/users", query, repeatable=True)


def session(user_id: str, session_id: str) -> Call:
    return user("DELETE", user_id, f"/sessions/{_known('Session', session_id)}")


def risk_check(
    user_id: str | int,
    device_id: str,
    ip: str,
    user_agent: str | None,
    completed: bool | None,
    idempotency_key: str | None,
) -> Call:
    body: dict[str, Any] = {
        "userId": user_id,
        "deviceId": device_id,
        "ip": ip,
        "userAgent": user_agent,
        "completed": completed,
    }
    return Call(
        "POST",
        "/api/risk/checks",
        body={name: value for name, value in body.items() if value is not None},
        headers={"Idempotency-Key": idempotency_key or str(uuid.uuid4())},
        repeatable=True,
        timeout=RISK_TIMEOUT,
    )


def risk_outcome(check_id: str, outcome: str) -> Call:
    path = f"/api/risk/checks/{quote(check_id, safe='')}/outcome"
    return Call("POST", path, body={"outcome": outcome}, timeout=RISK_TIMEOUT)


def risk_failure(user_id: str | int) -> Call:
    return Call("POST", "/api/risk/failures", body={"userId": user_id}, timeout=RISK_TIMEOUT)


def risk_forget(user_id: str | int) -> Call:
    return Call("POST", "/api/risk/users/delete", body={"userId": user_id})
