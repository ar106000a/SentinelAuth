package org.sentinelauth;

import java.time.Duration;
import java.util.Optional;

/** The API refused, or couldn't be reached. */
public final class SentinelAuthException extends RuntimeException {

    private final int status;
    private final String code;
    private final Duration retryAfter;

    SentinelAuthException(String message, int status, String code, Duration retryAfter, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.code = code;
        this.retryAfter = retryAfter;
    }

    /** The HTTP status; 0 when there was no answer. */
    public int status() {
        return status;
    }

    /** For your code, such as NOT_FOUND. Messages may change, codes don't. */
    public String code() {
        return code;
    }

    /** How long to wait, with RATE_LIMITED. */
    public Optional<Duration> retryAfter() {
        return Optional.ofNullable(retryAfter);
    }
}
