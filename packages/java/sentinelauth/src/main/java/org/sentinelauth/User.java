package org.sentinelauth;

import java.time.Instant;
import java.util.Map;

/**
 * One of your users.
 *
 * @param id {@code sub} in access tokens, {@code userId} in webhooks
 * @param isVerified they confirmed their email address
 * @param mfaEnabled they turned two-factor on
 * @param blocked your team keeps them out
 * @param frozen they reported a change that wasn't theirs
 * @param lastLoginAt null if they never signed in
 */
public record User(
    String id,
    String email,
    boolean isVerified,
    boolean mfaEnabled,
    boolean blocked,
    boolean frozen,
    Instant lastLoginAt,
    Instant createdAt) {

    static User from(Map<String, Object> json) {
        return new User(
            Json.text(json, "id"),
            Json.text(json, "email"),
            Json.flag(json, "isVerified"),
            Json.flag(json, "mfaEnabled"),
            Json.flag(json, "blocked"),
            Json.flag(json, "frozen"),
            Json.instant(json, "lastLoginAt"),
            Json.instant(json, "createdAt"));
    }
}
