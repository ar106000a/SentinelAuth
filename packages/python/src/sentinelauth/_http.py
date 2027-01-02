"""One request to the API, for both clients."""

from __future__ import annotations

from dataclasses import dataclass, field
from importlib.metadata import PackageNotFoundError, version
from typing import Any

import httpx

from .errors import SentinelAuthConfigError, SentinelAuthError

try:
    _VERSION = version("sentinelauth")
except PackageNotFoundError:  # run from a copy of the source
    _VERSION = "0"


@dataclass(frozen=True)
class Call:
    method: str
    path: str
    query: dict[str, Any] = field(default_factory=dict)
    body: dict[str, Any] | None = None
    headers: dict[str, str] = field(default_factory=dict)
    repeatable: bool = False
    """Doing it twice is the same as doing it once."""
    timeout: float | None = None


class _Requests:
    def __init__(self, api_url: str, secret_key: str | None, timeout: float) -> None:
        self._api_url = api_url.strip().rstrip("/")
        self._secret_key = (secret_key or "").strip()
        self._timeout = timeout

    def _arguments(self, call: Call) -> dict[str, Any]:
        # Checked at the first call: an app that only checks tokens needs no key.
        if not self._secret_key:
            raise SentinelAuthConfigError(
                "SentinelAuth: the secret key is missing. Set SENTINEL_SECRET_KEY on "
                "your server, or pass secret_key."
            )
        if self._secret_key.startswith("pk_"):
            raise SentinelAuthConfigError(
                "SentinelAuth: this is the publishable key (pk_…). Your server needs "
                "the secret key (sk_…)."
            )
        return {
            "method": call.method,
            "url": self._api_url + call.path,
            "params": {k: v for k, v in call.query.items() if v is not None},
            "json": call.body,
            "headers": {
                "Authorization": f"Bearer {self._secret_key}",
                "User-Agent": f"sentinelauth-python/{_VERSION}",
                **call.headers,
            },
            "timeout": call.timeout or self._timeout,
            "follow_redirects": False,
        }


class Http(_Requests):
    def __init__(self, client: httpx.Client, *settings: Any) -> None:
        super().__init__(*settings)
        self._client = client

    def send(self, call: Call) -> Any:
        arguments = self._arguments(call)
        try:
            try:
                answer = self._client.request(**arguments)
            except httpx.TransportError as error:
                if not _again(call, error):
                    raise
                answer = self._client.request(**arguments)
        except httpx.TransportError as error:
            raise _unreachable(error) from error
        return _read(answer)


class AsyncHttp(_Requests):
    def __init__(self, client: httpx.AsyncClient, *settings: Any) -> None:
        super().__init__(*settings)
        self._client = client

    async def send(self, call: Call) -> Any:
        arguments = self._arguments(call)
        try:
            try:
                answer = await self._client.request(**arguments)
            except httpx.TransportError as error:
                if not _again(call, error):
                    raise
                answer = await self._client.request(**arguments)
        except httpx.TransportError as error:
            raise _unreachable(error) from error
        return _read(answer)


def _again(call: Call, error: Exception) -> bool:
    # Not after a timeout: whoever waits has waited long enough.
    return call.repeatable and not isinstance(error, httpx.TimeoutException)


def _unreachable(error: Exception) -> SentinelAuthError:
    return SentinelAuthError(
        "SentinelAuth didn't answer in time."
        if isinstance(error, httpx.TimeoutException)
        else "SentinelAuth couldn't be reached.",
        0,
        "NO_CONNECTION",
    )


def _read(answer: httpx.Response) -> Any:
    if answer.status_code == 204:
        return None
    try:
        body = answer.json()
    except ValueError:
        body = None
    body = body if isinstance(body, dict) else {}
    if answer.is_success and body.get("data") is not None:
        return body["data"]

    error = body.get("error")
    error = error if isinstance(error, dict) else {}
    wait = answer.headers.get("retry-after", "")
    raise SentinelAuthError(
        error.get("message") or f"SentinelAuth answered with status {answer.status_code}.",
        answer.status_code,
        error.get("code") or "UNEXPECTED_ANSWER",
        int(wait) if wait.isascii() and wait.isdigit() else None,
    )
