"""What the API answers."""

from __future__ import annotations

import re
from dataclasses import dataclass, field, fields
from datetime import datetime
from typing import Any, TypeVar

T = TypeVar("T")


@dataclass(frozen=True)
class SessionUser:
    id: str
    email: str
    is_verified: bool


@dataclass(frozen=True)
class Session:
    """Who is calling, as their access token says."""

    user: SessionUser
    session_id: str
    token: str = field(repr=False)
    """The access token itself, for calling your other backends."""
    expires_at: datetime
    """When the access token expires."""


@dataclass(frozen=True)
class User:
    id: str
    """`sub` in access tokens, `userId` in webhooks."""
    email: str
    is_verified: bool
    """They confirmed their email address."""
    mfa_enabled: bool
    """They turned two-factor on."""
    blocked: bool
    """Your team keeps them out."""
    frozen: bool
    """They reported a change that wasn't theirs."""
    last_login_at: datetime | None
    """None if they never signed in."""
    created_at: datetime


@dataclass(frozen=True)
class UserPage:
    users: list[User]
    next_cursor: str | None
    """For the next page; None on the last."""


@dataclass(frozen=True)
class UserSession:
    id: str
    device: str
    """For people to recognise it by, such as "Chrome on macOS"."""
    ip_address: str | None
    created_at: datetime
    last_used_at: datetime | None


@dataclass(frozen=True)
class RiskCheck:
    id: str | None
    """For report_outcome(). None when this month's checks are used up."""
    score: float | None
    """0 to 1, higher is riskier. It isn't a probability."""
    status: str
    """scored, or why there is no score: no_history, engine_unavailable, limit_reached."""
    signals: list[str]
    """What was unusual, such as new_device. Don't show it to the person signing in."""
    history: str
    """How well we know the user: none, short or enough."""
    missing: list[str]
    """What we couldn't look at, such as location."""
    model_version: str | None


@dataclass(frozen=True)
class WebhookEvent:
    id: str
    """The same when an event comes twice."""
    type: str
    """Such as user.created. Ignore types you don't know: there may be new ones."""
    timestamp: datetime | None
    """When it happened."""
    data: dict[str, Any]
    """Named as in the docs: data["userId"]."""


def read(model: type[T], answer: dict[str, Any]) -> T:
    """Fills a model from JSON. Fields that are new to us are left out."""
    values = {}
    for name in (f.name for f in fields(model)):  # type: ignore[arg-type]
        value = answer.get(re.sub(r"_(\w)", lambda m: m[1].upper(), name))
        values[name] = when(value) if name.endswith("_at") else value
    return model(**values)


def when(value: str | None) -> datetime | None:
    # Python 3.10 doesn't know the Z.
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None
