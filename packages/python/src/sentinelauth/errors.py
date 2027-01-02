"""What can go wrong."""

from __future__ import annotations


class SentinelAuthConfigError(Exception):
    """A setting is missing or can't be right. The message says what to change."""


class SentinelAuthError(Exception):
    """The API refused, or couldn't be reached."""

    def __init__(
        self, message: str, status: int, code: str, retry_after: float | None = None
    ) -> None:
        super().__init__(message)
        self.status = status
        """The HTTP status; 0 when there was no answer."""
        self.code = code
        """For your code, such as NOT_FOUND. Messages may change, codes don't."""
        self.retry_after = retry_after
        """Seconds to wait, with RATE_LIMITED."""


class WebhookSignatureError(Exception):
    """Not a webhook of ours, or an old one: answer with status 400."""
