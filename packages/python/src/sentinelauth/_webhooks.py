from __future__ import annotations

import base64
import hashlib
import hmac
import json
from collections.abc import Mapping, Sequence
from time import time

from .errors import SentinelAuthConfigError, WebhookSignatureError
from .models import WebhookEvent, when

MAX_AGE = 5 * 60
"""Seconds. An older one may be somebody sending it a second time."""


class Webhooks:
    def __init__(self, secrets: str | Sequence[str] | None) -> None:
        self._secrets = [secrets] if isinstance(secrets, str) else list(secrets or [])

    def verify(self, raw_body: str | bytes, headers: Mapping[str, str]) -> WebhookEvent:
        """Returns the event, or raises WebhookSignatureError if it isn't from
        SentinelAuth. `raw_body` is the body as it came in, before any parsing."""
        keys = self._keys()
        if isinstance(raw_body, str):
            raw_body = raw_body.encode()
        if not isinstance(raw_body, (bytes, bytearray)):
            raise SentinelAuthConfigError(
                "SentinelAuth: verify() needs the raw body, as bytes or text, not the parsed JSON."
            )
        given = {name.lower(): value for name, value in headers.items()}
        event_id = given.get("webhook-id")
        timestamp = given.get("webhook-timestamp")
        signatures = given.get("webhook-signature")
        if not event_id or not timestamp or not signatures:
            raise WebhookSignatureError("The webhook headers are missing.")
        try:
            age = abs(time() - float(timestamp))
        except ValueError:
            age = float("inf")
        if not age <= MAX_AGE:
            raise WebhookSignatureError("The webhook is too old.")

        signed = f"{event_id}.{timestamp}.".encode() + raw_body
        expected = [
            b"v1," + base64.b64encode(hmac.digest(key, signed, hashlib.sha256)) for key in keys
        ]
        if not any(
            hmac.compare_digest(one.encode(), right)
            for one in signatures.split(" ")
            for right in expected
        ):
            raise WebhookSignatureError("The signature is wrong.")
        event = json.loads(raw_body)
        return WebhookEvent(
            id=event_id,
            type=event.get("type", ""),
            timestamp=when(event.get("timestamp")),
            data=event.get("data", {}),
        )

    def _keys(self) -> list[bytes]:
        keys = []
        for secret in self._secrets:
            prefix, _, value = secret.strip().partition("whsec_")
            try:
                keys.append(b"" if prefix else base64.b64decode(value + "=" * (-len(value) % 4)))
            except ValueError:
                keys.append(b"")
        if not keys or not all(keys):
            raise SentinelAuthConfigError(
                "SentinelAuth: SENTINEL_WEBHOOK_SECRET is missing or doesn't start with "
                "whsec_. You got it when you added the webhook. You can also pass "
                "webhook_secret."
            )
        return keys
