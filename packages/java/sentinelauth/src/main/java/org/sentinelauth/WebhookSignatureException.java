package org.sentinelauth;

/** Not a webhook of ours, or an old one: answer with status 400. */
public final class WebhookSignatureException extends RuntimeException {

    WebhookSignatureException(String message) {
        super(message);
    }
}
