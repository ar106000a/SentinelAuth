from __future__ import annotations

import base64
import hashlib
import hmac
import json
import threading
import time
from datetime import datetime, timezone

import pytest
from conftest import KeyServer

import sentinelauth._tokens as tokens
from sentinelauth import SentinelAuth, SentinelAuthConfigError, SentinelAuthError


def part(value: object) -> str:
    return base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b"=").decode()


def test_says_whose_token_it_is(make, keys, mine):
    token = mine.token()
    session = make(jwks_url=keys.url).verify_token(token)
    assert (session.user.id, session.user.email) == ("u-1", "ada@example.com")
    assert session.user.is_verified is True
    assert session.session_id == "s-1"
    assert session.token == token
    assert session.expires_at > datetime.now(timezone.utc)
    assert token not in repr(session)


def test_refuses_everything_that_isnt_a_good_token_of_this_app(make, keys, mine, other):
    head, body, signature = mine.token().split(".")
    # Signed with the public key, as if it were a shared password.
    hs = f"{part({'alg': 'HS256', 'kid': 'a'})}.{body}"
    mac = hmac.new(mine.jwk["n"].encode(), hs.encode(), hashlib.sha256).digest()
    forged = part({"sub": "u-2", "iss": "sentinelauth", "exp": 9999999999})
    other.kid, real_kid = "a", other.kid
    wrong_key_same_name = other.token()
    other.kid = real_kid
    bad = {
        "empty": "",
        "not a token": "abc",
        "dots": "..",
        "not ASCII": "é.é.é",
        "expired": mine.token(-60),
        "another app's": other.token(),
        "another key under our name": wrong_key_same_name,
        "another issuer's": mine.token(iss="someone-else"),
        "without an end": mine.token(leave_out="exp"),
        "without a user": mine.token(leave_out="sub"),
        "changed": f"{head}.{forged}.{signature}",
        "unsigned": f"{part({'alg': 'none', 'kid': 'a'})}.{body}.",
        "confused": f"{hs}.{base64.urlsafe_b64encode(mac).rstrip(b'=').decode()}",
        "strange key ID": f"{part({'alg': 'RS256', 'kid': ['a']})}.{body}.{signature}",
    }
    app = make(jwks_url=keys.url)
    for what, token in bad.items():
        assert app.verify_token(token) is None, what


def test_takes_a_token_from_a_clock_that_is_ahead_of_ours(make, keys, mine):
    assert make(jwks_url=keys.url).verify_token(mine.token(iat=int(time.time()) + 60))


def test_raises_when_the_keys_cant_be_loaded(make, keys, mine):
    keys.status = 500
    with pytest.raises(SentinelAuthError) as raised:
        make(jwks_url=keys.url).verify_token(mine.token())
    assert raised.value.code == "NO_KEYS"
    with pytest.raises(SentinelAuthError):
        make(jwks_url="http://127.0.0.1:1/jwks.json").verify_token(mine.token())


def test_loads_the_keys_once_for_many_tokens(keys, mine):
    app, token, seen = SentinelAuth(jwks_url=keys.url), mine.token(), []
    keys.delay = 0.1
    threads = [
        threading.Thread(target=lambda: seen.append(app.verify_token(token))) for _ in range(8)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(seen) == 8 and all(seen)
    assert keys.requests == 1


def test_waiting_threads_share_a_failure_instead_of_trying_one_by_one(keys, mine):
    app, token, failed = SentinelAuth(jwks_url=keys.url), mine.token(), []
    keys.status, keys.delay = 500, 0.2

    def check() -> None:
        with pytest.raises(SentinelAuthError):
            app.verify_token(token)
        failed.append(1)

    threads = [threading.Thread(target=check) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(failed) == 8
    assert keys.requests <= 2


def test_follows_a_new_signing_key_and_forgets_the_old_one(make, keys, mine, other, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(tokens, "monotonic", lambda: now[0])
    app = make(jwks_url=keys.url)
    assert app.verify_token(mine.token())
    keys.keys = [other]
    # Strangers' key IDs must not make us load again and again.
    assert app.verify_token(other.token()) is None
    assert keys.requests == 1
    now[0] += 31
    assert app.verify_token(other.token())
    assert app.verify_token(mine.token()) is None


def test_old_keys_end_even_when_nobody_uses_the_new_one(make, keys, mine, other, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(tokens, "monotonic", lambda: now[0])
    app = make(jwks_url=keys.url)
    assert app.verify_token(mine.token())
    keys.keys = [other]
    now[0] += 601
    assert app.verify_token(mine.token()) is None


def test_says_which_setting_is_missing(make):
    for url in (None, "", "not an address"):
        with pytest.raises(SentinelAuthConfigError, match="SENTINEL_JWKS_URL"):
            make(jwks_url=url).verify_token("x")


def test_reads_the_header(make, keys, mine, monkeypatch):
    monkeypatch.setenv("SENTINEL_JWKS_URL", f" {keys.url} ")
    app, token = make(), mine.token()
    for good in (f"Bearer {token}", f"bearer {token}", f"Bearer  {token}"):
        assert app.authenticate(good).user.id == "u-1"
    for bad in (None, "", "Bearer", "Bearer ", token, f"Basic {token}", f"Bearer {token} x"):
        assert app.authenticate(bad) is None


def test_takes_only_rsa_keys_from_the_key_server(make, mine, other):
    server = KeyServer(mine)
    odd = type("Odd", (), {"jwk": {"kty": "new", "kid": "z"}})()
    server.keys = [odd, mine]
    assert make(jwks_url=server.url).verify_token(mine.token())
    server.server.shutdown()
    server.server.server_close()
