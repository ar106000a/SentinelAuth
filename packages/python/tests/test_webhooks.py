from __future__ import annotations

import base64
import hashlib
import hmac
import time

import pytest

import sentinelauth._webhooks as module
from sentinelauth import (
    AsyncSentinelAuth,
    SentinelAuth,
    SentinelAuthConfigError,
    WebhookSignatureError,
)


def secret_of(text: str) -> str:
    return "whsec_" + base64.b64encode(text.encode()).decode()


SECRET = secret_of("the first secret of this app")
NEXT_SECRET = secret_of("the second secret of this app")
BODY = (
    '{"type":"user.created","timestamp":"2027-01-20T09:00:00.000Z",'
    '"data":{"userId":"u-1","email":"ada@example.com","method":"password"}}'
)


def signed(secret: str = SECRET, body: str = BODY, seconds_ago: int = 0) -> dict[str, str]:
    timestamp = str(int(time.time()) - seconds_ago)
    mac = hmac.new(
        base64.b64decode(secret[6:]), f"msg_1.{timestamp}.{body}".encode(), hashlib.sha256
    )
    return {
        "webhook-id": "msg_1",
        "webhook-timestamp": timestamp,
        "webhook-signature": "v1," + base64.b64encode(mac.digest()).decode(),
    }


def verify(body, headers, secret=SECRET):
    return SentinelAuth(webhook_secret=secret).webhooks.verify(body, headers)


def test_returns_the_event_with_the_id_that_tells_repeats_apart():
    event = verify(BODY, signed())
    assert (event.id, event.type) == ("msg_1", "user.created")
    assert event.timestamp.year == 2027
    assert event.data["email"] == "ada@example.com"
    assert AsyncSentinelAuth(webhook_secret=SECRET).webhooks.verify(BODY, signed()) == event


def test_takes_bytes_and_header_names_in_any_case():
    upper = {name.upper(): value for name, value in signed().items()}
    assert verify(BODY.encode(), upper).id == "msg_1"


def test_agrees_with_the_example_of_the_standard_webhooks_specification(monkeypatch):
    monkeypatch.setattr(module, "time", lambda: 1614265330)
    # In two parts, so that scanners don't take it for a real one.
    secret = "whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
    event = verify(
        '{"test": 2432232314}',
        {
            "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
            "webhook-timestamp": "1614265330",
            "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
        },
        secret,
    )
    assert event.id == "msg_p5jXN8AQM9LWM0D4loKWxJek"


@pytest.mark.parametrize(
    "what, body, change",
    [
        ("another body", BODY.replace("u-1", "u-2"), {}),
        ("another ID", BODY, {"webhook-id": "msg_2"}),
        ("another secret", BODY, signed(NEXT_SECRET)),
        ("too old", BODY, signed(seconds_ago=360)),
        ("from the future", BODY, signed(seconds_ago=-360)),
        ("no ID", BODY, {"webhook-id": ""}),
        ("no signature", BODY, {"webhook-signature": ""}),
        ("no time", BODY, {"webhook-timestamp": ""}),
        ("time that is text", BODY, {"webhook-timestamp": "now"}),
        ("time that isn't a number", BODY, {"webhook-timestamp": "nan"}),
        (
            "another version",
            BODY,
            {"webhook-signature": signed()["webhook-signature"].replace("v1,", "v2,")},
        ),
        ("not ASCII", BODY, {"webhook-signature": "v1,é"}),
        ("not base64", BODY, {"webhook-signature": "v1,a"}),
    ],
)
def test_refuses_what_isnt_from_us(what, body, change):
    with pytest.raises(WebhookSignatureError):
        verify(body, {**signed(), **change})


def test_refuses_a_request_without_our_headers():
    with pytest.raises(WebhookSignatureError, match="headers"):
        verify(BODY, {})


def test_finds_the_right_signature_among_several():
    headers = signed()
    headers["webhook-signature"] = f"v1,AAAA v1a,xyz {headers['webhook-signature']}"
    assert verify(BODY, headers).id == "msg_1"


def test_takes_two_secrets_while_one_replaces_the_other():
    for secret in (SECRET, NEXT_SECRET):
        assert verify(BODY, signed(secret), [SECRET, NEXT_SECRET]).id == "msg_1"


def test_explains_a_body_that_was_parsed_already():
    with pytest.raises(SentinelAuthConfigError, match="raw body"):
        verify({"type": "user.created"}, signed())


def test_asks_for_the_secret(monkeypatch):
    for secret in (None, "abc", "whsec_", "whsec_é", []):
        with pytest.raises(SentinelAuthConfigError, match="SENTINEL_WEBHOOK_SECRET"):
            verify(BODY, signed(), secret)
    monkeypatch.setenv("SENTINEL_WEBHOOK_SECRET", SECRET)
    assert SentinelAuth().webhooks.verify(BODY, signed()).id == "msg_1"
