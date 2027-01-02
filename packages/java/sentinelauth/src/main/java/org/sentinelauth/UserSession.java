package org.sentinelauth;

import java.time.Instant;
import java.util.Map;

/**
 * Where a user is signed in.
 *
 * @param device for people to recognise it by, such as "Chrome on macOS"
 * @param ipAddress may be null
 * @param lastUsedAt may be null
 */
public record UserSession(String id, String device, String ipAddress, Instant createdAt, Instant lastUsedAt) {

    static UserSession from(Map<String, Object> json) {
        return new UserSession(
            Json.text(json, "id"),
            Json.text(json, "device"),
            Json.text(json, "ipAddress"),
            Json.instant(json, "createdAt"),
            Json.instant(json, "lastUsedAt"));
    }
}
