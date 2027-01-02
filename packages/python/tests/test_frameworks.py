"""The same requests against each framework."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import django
import pytest
from django.conf import settings
from django.http import HttpRequest, JsonResponse
from django.test import AsyncClient, Client
from django.urls import path
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from flask import Flask, g

import sentinelauth.django
import sentinelauth.fastapi
import sentinelauth.flask
from sentinelauth import AsyncSentinelAuth, SentinelAuth, SentinelAuthError, Session

settings.configure(ROOT_URLCONF=__name__, ALLOWED_HOSTS=["*"], SECRET_KEY="test")
django.setup()
urlpatterns: list[Any] = []

Get = Callable[[dict[str, str]], tuple[int, Any, str | None]]


def fastapi_with(app: SentinelAuth | AsyncSentinelAuth) -> Get:
    api = FastAPI()

    signed_in = Depends(sentinelauth.fastapi.require_auth(app))

    @api.get("/me")
    def me(auth: Session = signed_in):
        return {"id": auth.user.id}

    client = TestClient(api)

    def get(headers):
        answer = client.get("/me", headers=headers)
        return answer.status_code, answer.json(), answer.headers.get("www-authenticate")

    get.api = api  # type: ignore[attr-defined]
    return get


def flask_with(app: SentinelAuth) -> Get:
    api = Flask(__name__)
    api.testing = True

    @api.get("/me")
    @sentinelauth.flask.require_auth(app)
    def me():
        return {"id": g.auth.user.id}

    def get(headers):
        answer = api.test_client().get("/me", headers=headers)
        return answer.status_code, answer.json, answer.headers.get("www-authenticate")

    return get


def django_with(app: SentinelAuth) -> Get:
    @sentinelauth.django.require_auth(app)
    def me(request: HttpRequest):
        return JsonResponse({"id": request.auth.user.id})

    urlpatterns[:] = [path("me", me)]
    django.urls.clear_url_caches()

    def get(headers):
        answer = Client().get("/me", headers=headers)
        return answer.status_code, answer.json(), answer.headers.get("www-authenticate")

    return get


FRAMEWORKS = {
    "fastapi": (fastapi_with, SentinelAuth),
    "fastapi, async": (fastapi_with, AsyncSentinelAuth),
    "flask": (flask_with, SentinelAuth),
    "django": (django_with, SentinelAuth),
}


@pytest.mark.parametrize("name", FRAMEWORKS)
def test_lets_signed_in_users_through_and_nobody_else(name, keys, mine, other):
    build, client = FRAMEWORKS[name]
    get = build(client(jwks_url=keys.url))
    status, body, _ = get({"Authorization": f"Bearer {mine.token()}"})
    assert (status, body) == (200, {"id": "u-1"})
    field = "detail" if "fastapi" in name else "error"
    for headers in (
        {},
        {"Authorization": "Bearer abc"},
        {"Authorization": f"Bearer {mine.token(-60)}"},
        {"Authorization": f"Bearer {other.token()}"},
        {"Authorization": f"Basic {mine.token()}"},
    ):
        assert get(headers) == (401, {field: "Sign in first"}, "Bearer")


@pytest.mark.parametrize("name", FRAMEWORKS)
def test_isnt_a_401_when_the_keys_cant_be_loaded(name, keys, mine):
    keys.status = 500
    build, client = FRAMEWORKS[name]
    get = build(client(jwks_url=keys.url))
    with pytest.raises(SentinelAuthError):
        get({"Authorization": f"Bearer {mine.token()}"})


def test_fastapi_describes_the_token_in_its_own_docs(keys):
    spec = fastapi_with(SentinelAuth(jwks_url=keys.url)).api.openapi()  # type: ignore[attr-defined]
    assert spec["paths"]["/me"]["get"]["security"] == [{"SentinelAuth": []}]


@pytest.mark.parametrize("client", [SentinelAuth, AsyncSentinelAuth])
def test_django_async_views(client, keys, mine):
    import asyncio

    @sentinelauth.django.require_auth(client(jwks_url=keys.url))
    async def me(request: HttpRequest):
        return JsonResponse({"id": request.auth.user.id})

    urlpatterns[:] = [path("me", me)]
    django.urls.clear_url_caches()

    async def ask():
        good = await AsyncClient().get("/me", headers={"Authorization": f"Bearer {mine.token()}"})
        return good.json(), (await AsyncClient().get("/me")).status_code

    assert asyncio.run(ask()) == ({"id": "u-1"}, 401)


def test_flask_async_views(keys, mine):
    api = Flask(__name__)

    @api.get("/me")
    @sentinelauth.flask.require_auth(SentinelAuth(jwks_url=keys.url))
    async def me():
        return {"id": g.auth.user.id}

    answer = api.test_client().get("/me", headers={"Authorization": f"Bearer {mine.token()}"})
    assert answer.json == {"id": "u-1"}


def test_an_async_client_needs_an_async_framework(keys):
    with pytest.raises(TypeError, match="SentinelAuth\\(\\)"):
        sentinelauth.flask.require_auth(AsyncSentinelAuth(jwks_url=keys.url))  # type: ignore[arg-type]
    with pytest.raises(TypeError, match="async def"):

        @sentinelauth.django.require_auth(AsyncSentinelAuth(jwks_url=keys.url))
        def me(request):
            pass
