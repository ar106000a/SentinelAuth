package org.sentinelauth;

/**
 * A sign-in to check.
 *
 * @param userId your own ID for the user. No email address.
 * @param deviceId a random ID that your server keeps in an HttpOnly cookie
 * @param ip the visitor's address, not your proxy's
 * @param userAgent may be null
 * @param completed true when this sign-in goes through whatever we answer; may be null
 */
public record SignIn(String userId, String deviceId, String ip, String userAgent, Boolean completed) {

    public SignIn(String userId, String deviceId, String ip) {
        this(userId, deviceId, ip, null, null);
    }

    public SignIn withUserAgent(String userAgent) {
        return new SignIn(userId, deviceId, ip, userAgent, completed);
    }

    public SignIn withCompleted(boolean completed) {
        return new SignIn(userId, deviceId, ip, userAgent, completed);
    }
}
