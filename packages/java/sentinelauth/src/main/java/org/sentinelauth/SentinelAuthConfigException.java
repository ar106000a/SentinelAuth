package org.sentinelauth;

/** A setting is missing or can't be right. The message says what to change. */
public final class SentinelAuthConfigException extends RuntimeException {

    SentinelAuthConfigException(String message) {
        super(message);
    }
}
