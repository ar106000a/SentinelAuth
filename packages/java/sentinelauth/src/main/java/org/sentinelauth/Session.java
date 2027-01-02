package org.sentinelauth;

import java.time.Instant;

/**
 * Who is calling, as their access token says.
 *
 * @param token the access token itself, for calling your other backends
 * @param expiresAt when the access token expires
 */
public record Session(User user, String sessionId, String token, Instant expiresAt) {

    /** @param isVerified they confirmed their email address */
    public record User(String id, String email, boolean isVerified) { }

    /** Without the token, so that it doesn't end up in logs. */
    @Override
    public String toString() {
        return "Session[user=" + user + ", sessionId=" + sessionId + ", expiresAt=" + expiresAt + "]";
    }
}
