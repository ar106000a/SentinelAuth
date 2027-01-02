from __future__ import annotations

import dataclasses
import json
import logging
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest

from sentinelauth import (
    AsyncSentinelAuth,
    RiskCheck,
    SentinelAuth,
    SentinelAuthConfigError,
    SentinelAuthError,
    User,
    UserSession,
)

ID = "0b9f7c0e-5d0e-4c53-a0c4-8f7f0c2f3f55"
SESSION = "3f0c1f0e-7a53-4f0e-9d55-0d3c1a1b8c11"
SIGN_IN = {"user_id": "42", "device_id": "q7Jw2nT0cV5xRk9B", "ip": "1.1.1.1"}
USER = {
    "id": ID,
    "email": "ada@example.com",
    "isVerified": True,
    "mfaEnabled": False,
    "blocked": False,
    "frozen": False,
    "lastLoginAt": None,
    "createdAt": "2027-01-20T09:00:00.000Z",
}
CHECK = {
    "id": ID,
    "score": 0.5,
    "status": "scored",
    "signals": ["new_device"],
    "history": "short",
    "missing": [],
    "modelVersion": "3",
}
SPEC = json.loads((Path(__file__).parents[3] / "api/openapi.json").read_text())


class Api:
    """Stands in for our API and remembers what it was asked."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.answers: list[Any] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        answer = self.answers.pop(0) if self.answers else self.usual(request)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def usual(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.startswith("/api/risk/"):
            return ok(CHECK) if path.endswith("/checks") else httpx.Response(204)
        if path == "/api/users":
            return ok({"users": [USER], "nextCursor": None})
        if path.endswith("/sessions"):
            return ok({"ended": 2} if request.method == "DELETE" else {"sessions": []})
        return ok(USER)


def ok(data: Any) -> httpx.Response:
    return httpx.Response(200, json={"success": True, "data": data})


def refused(status: int, message: str, code: str, headers: Any = None) -> httpx.Response:
    body = {"success": False, "error": {"message": message, "code": code}}
    return httpx.Response(status, json=body, headers=headers)


@pytest.fixture
def api() -> Api:
    return Api()


@pytest.fixture
def app(make, api):
    return with_api(make, api)


def with_api(make: Any, api: Api, **options: Any) -> Any:
    is_sync = make is SentinelAuth
    client = (httpx.Client if is_sync else httpx.AsyncClient)(
        transport=httpx.MockTransport(api if is_sync else waited(api))
    )
    return make(**{"secret_key": "sk_test", "http_client": client, **options})


def waited(api: Api) -> Any:
    async def handle(request: httpx.Request) -> httpx.Response:
        return api(request)

    return handle


def test_calls_every_operation_of_the_server_api(app, api):
    app.users.list()
    app.users.get(ID)
    app.users.delete(ID)
    app.users.block(ID)
    app.users.unblock(ID)
    app.users.list_sessions(ID)
    app.users.end_session(ID, SESSION)
    assert app.users.end_all_sessions(ID) == 2
    assert app.risk.check(**SIGN_IN)
    app.risk.report_outcome(ID, "completed")
    app.risk.report_failure("42")
    app.risk.delete_user("42")
    called = [
        f"{call.method} {call.url.path}".replace(
            f"sessions/{SESSION}", "sessions/{sessionId}"
        ).replace(ID, "{id}")
        for call in api.calls
    ]
    described = [
        f"{method.upper()} {path}" for path, methods in SPEC["paths"].items() for method in methods
    ]
    assert sorted(called) == sorted(described)


@pytest.mark.parametrize(
    "model, schema", [(User, "User"), (UserSession, "Session"), (RiskCheck, "RiskCheck")]
)
def test_answers_have_the_fields_of_the_api(model, schema):
    camel = {
        re.sub(r"_(\w)", lambda m: m[1].upper(), field.name) for field in dataclasses.fields(model)
    }
    assert camel == set(SPEC["components"]["schemas"][schema]["properties"])


def test_reads_the_answers(app, api):
    user = app.users.get(ID)
    assert user.is_verified and user.last_login_at is None
    assert user.created_at == datetime(2027, 1, 20, 9, tzinfo=timezone.utc)
    api.answers = [ok({**USER, "somethingNew": 1})]
    assert app.users.get(ID) == user
    check = app.risk.check(**SIGN_IN)
    assert (check.score, check.signals, check.model_version) == (0.5, ["new_device"], "3")


def test_sends_the_secret_key_and_the_filters(app, api):
    app.users.list(email="a+b@example.com", limit=5)
    [call] = api.calls
    assert call.url.query == b"email=a%2Bb%40example.com&limit=5"
    assert call.headers["authorization"] == "Bearer sk_test"
    assert re.match(r"sentinelauth-python/\d", call.headers["user-agent"])


def test_goes_through_all_pages(app, api):
    api.answers = [
        ok({"users": [USER, USER], "nextCursor": "next"}),
        ok({"users": [USER], "nextCursor": None}),
    ]
    assert len(list(app.users.all())) == 3
    assert api.calls[0].url.params["limit"] == "100"
    assert api.calls[1].url.params["cursor"] == "next"


def test_finds_one_by_email_or_none(app, api):
    assert app.users.find_by_email("ada@example.com").id == ID
    api.answers = [ok({"users": [], "nextCursor": None})]
    assert app.users.find_by_email("ada@example.com") is None


def test_never_sends_an_id_that_could_change_the_address(app, api):
    for bad in ("", ".", "..", "../risk/failures", "a/b", "?x", ID + "\n"):
        with pytest.raises(SentinelAuthError) as raised:
            app.users.delete(bad)
        assert (raised.value.status, raised.value.code) == (404, "NOT_FOUND")
        with pytest.raises(SentinelAuthError):
            app.users.end_session(ID, bad)
    assert api.calls == []


def test_raises_what_the_api_says(app, api):
    api.answers = [refused(429, "Too many", "RATE_LIMITED", {"Retry-After": "7"})]
    with pytest.raises(SentinelAuthError, match="Too many") as raised:
        app.users.block(ID)
    error = raised.value
    assert (error.status, error.code, error.retry_after) == (429, "RATE_LIMITED", 7)


@pytest.mark.parametrize(
    "status, text", [(502, "<html>"), (200, "<html>"), (200, "[]"), (500, '{"error":"x"}')]
)
def test_understands_an_answer_that_isnt_ours(app, api, status, text):
    api.answers = [httpx.Response(status, text=text)]
    with pytest.raises(SentinelAuthError) as raised:
        app.users.block(ID)
    assert (raised.value.status, raised.value.code) == (status, "UNEXPECTED_ANSWER")


def test_reads_again_after_a_lost_connection_but_doesnt_delete_again(app, api):
    api.answers = [httpx.ConnectError("lost")]
    assert app.users.get(ID).id == ID
    assert len(api.calls) == 2

    api.calls.clear()
    api.answers = [httpx.ConnectError("lost")]
    with pytest.raises(SentinelAuthError) as raised:
        app.users.delete(ID)
    assert (raised.value.status, raised.value.code) == (0, "NO_CONNECTION")
    assert len(api.calls) == 1


def test_doesnt_ask_again_after_a_timeout(app, api):
    api.answers = [httpx.ReadTimeout("slow")]
    with pytest.raises(SentinelAuthError, match="in time"):
        app.users.get(ID)
    assert len(api.calls) == 1


def test_waits_shorter_for_risk_checks(make, api):
    app = with_api(make, api, timeout=7)
    app.users.get(ID)
    app.risk.check(**SIGN_IN)
    waits = [call.extensions["timeout"]["read"] for call in api.calls]
    assert waits == [7, 2]


def test_the_secret_key_comes_from_the_environment(make, api, monkeypatch):
    monkeypatch.setenv("SENTINEL_SECRET_KEY", " sk_env ")
    monkeypatch.setenv("SENTINEL_API_URL", "https://api.example.com/")
    with_api(make, api, secret_key=None).users.get(ID)
    assert str(api.calls[0].url) == f"https://api.example.com/api/users/{ID}"
    assert api.calls[0].headers["authorization"] == "Bearer sk_env"


@pytest.mark.parametrize("key", [None, "", "pk_test"])
def test_asks_for_a_missing_or_wrong_secret_key(make, api, key):
    with pytest.raises(SentinelAuthConfigError, match="secret key"):
        with_api(make, api, secret_key=key).users.get(ID)


@pytest.mark.parametrize("client", [SentinelAuth, AsyncSentinelAuth])
def test_secrets_arent_printed(client):
    app = client(secret_key="sk_test", webhook_secret="whsec_c2VjcmV0")
    for thing in (app, app.users, app.risk, app.webhooks):
        assert not re.search("sk_test|whsec", repr(thing))


def test_risk_never_stands_in_the_way_of_a_sign_in(make, api):
    heard: list[Exception] = []
    risk = with_api(make, api, on_risk_error=heard.append).risk
    api.answers = [httpx.ConnectError("lost")] * 2
    assert risk.check(**SIGN_IN) is None
    api.answers = [refused(401, "No", "X") for _ in range(3)]
    assert risk.check(**SIGN_IN) is None
    risk.report_outcome(ID, "completed")
    risk.report_failure("42")
    assert make(on_risk_error=heard.append).risk.check(**SIGN_IN) is None
    assert len(heard) == 5


def test_failed_risk_checks_go_to_the_log(app, api, caplog):
    api.answers = [refused(401, "Invalid API key", "X")]
    with caplog.at_level(logging.ERROR, "sentinelauth"):
        app.risk.check(**SIGN_IN)
    assert "Invalid API key" in caplog.text


def test_asks_twice_with_the_same_key_so_that_it_counts_once(app, api):
    api.answers = [httpx.ConnectError("lost")]
    assert app.risk.check(**SIGN_IN)
    first, second = (call.headers["idempotency-key"] for call in api.calls)
    assert first == second and len(first) >= 16
    assert json.loads(api.calls[0].content) == {
        "userId": "42",
        "deviceId": "q7Jw2nT0cV5xRk9B",
        "ip": "1.1.1.1",
    }


def test_sends_the_optional_fields(app, api):
    app.risk.check(**SIGN_IN, user_agent="curl", completed=True, idempotency_key="k" * 16)
    body = json.loads(api.calls[0].content)
    assert (body["userAgent"], body["completed"]) == ("curl", True)
    assert set(body) == set(
        SPEC["paths"]["/api/risk/checks"]["post"]["requestBody"]["content"]["application/json"][
            "schema"
        ]["properties"]
    )
    assert api.calls[0].headers["idempotency-key"] == "k" * 16


def test_does_nothing_for_a_check_without_an_id(app, api):
    app.risk.report_outcome(None, "completed")
    assert api.calls == []


def test_raises_when_a_user_couldnt_be_forgotten(app, api):
    api.answers = [refused(500, "No", "X")]
    with pytest.raises(SentinelAuthError, match="No"):
        app.risk.delete_user("42")


def test_closes_the_connections():
    with SentinelAuth() as app:
        assert app.users
    client = httpx.Client()
    SentinelAuth(http_client=client).close()
    assert not client.is_closed  # yours stays yours
