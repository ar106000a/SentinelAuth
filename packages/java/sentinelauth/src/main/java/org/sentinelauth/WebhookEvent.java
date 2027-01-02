package org.sentinelauth;

import java.time.Instant;
import java.util.Map;

/**
 * Something that happened.
 *
 * @param id the same when an event comes twice
 * @param type such as {@code user.created}. Ignore types you don't know: there may be new ones.
 * @param timestamp when it happened
 * @param data named as in the docs: {@code data.get("userId")}
 */
public record WebhookEvent(String id, String type, Instant timestamp, Map<String, Object> data) { }
