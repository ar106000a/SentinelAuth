/** A setting is missing or can't be right. The message says what to change. */
export class SentinelAuthConfigError extends Error {
  override name = "SentinelAuthConfigError";
}

/** The API refused, or couldn't be reached. */
export class SentinelAuthError extends Error {
  override name = "SentinelAuthError";

  constructor(
    message: string,
    /** The HTTP status; 0 when there was no answer. */
    readonly status: number,
    /** For your code, such as NOT_FOUND. Messages may change, codes don't. */
    readonly code: string,
    /** Seconds to wait, with RATE_LIMITED. */
    readonly retryAfter?: number,
    options?: ErrorOptions
  ) {
    super(message, options);
  }
}

/** Not a webhook of ours, or an old one: answer with status 400. */
export class WebhookSignatureError extends Error {
  override name = "WebhookSignatureError";
}
