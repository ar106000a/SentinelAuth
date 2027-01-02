package org.sentinelauth;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.text.ParseException;
import java.time.Clock;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Checks that a webhook comes from SentinelAuth. */
public final class Webhooks {

    /** An older one may be somebody sending it a second time. */
    private static final double MAX_AGE_SECONDS = 5 * 60;
    private static final String PREFIX = "whsec_";

    private final List<String> secrets;
    private final Clock clock;

    Webhooks(List<String> secrets, Clock clock) {
        this.secrets = secrets;
        this.clock = clock;
    }

    /**
     * Returns the event, or throws a {@link WebhookSignatureException} if it isn't from
     * SentinelAuth.
     *
     * @param rawBody the body as it came in, before any parsing
     * @param headers gives a header by its name: {@code request::getHeader} or
     *     {@code headers::getFirst}
     */
    public WebhookEvent verify(byte[] rawBody, UnaryOperator<String> headers) {
        List<byte[]> keys = keys();
        String id = header(headers, "webhook-id");
        String timestamp = header(headers, "webhook-timestamp");
        String signatures = header(headers, "webhook-signature");
        if (id.isEmpty() || timestamp.isEmpty() || signatures.isEmpty()) {
            throw new WebhookSignatureException("The webhook headers are missing.");
        }
        if (!(age(timestamp) <= MAX_AGE_SECONDS)) {
            throw new WebhookSignatureException("The webhook is too old.");
        }
        List<byte[]> expected = keys.stream().map(key -> signature(key, id, timestamp, rawBody)).toList();
        boolean valid = Stream.of(signatures.split(" "))
            .map(given -> given.getBytes(StandardCharsets.UTF_8))
            .anyMatch(given -> expected.stream().anyMatch(right -> MessageDigest.isEqual(given, right)));
        if (!valid) {
            throw new WebhookSignatureException("The signature is wrong.");
        }
        try {
            Map<String, Object> event = Json.parse(new String(rawBody, StandardCharsets.UTF_8));
            return new WebhookEvent(
                id,
                Objects.requireNonNullElse(Json.text(event, "type"), ""),
                Json.instant(event, "timestamp"),
                Objects.requireNonNullElse(Json.object(event, "data"), Map.of()));
        } catch (ParseException error) {
            throw new WebhookSignatureException("The body isn't JSON.");
        }
    }

    private static String header(UnaryOperator<String> headers, String name) {
        return Objects.requireNonNullElse(headers.apply(name), "");
    }

    private double age(String timestamp) {
        try {
            return Math.abs(clock.millis() / 1000.0 - Double.parseDouble(timestamp));
        } catch (NumberFormatException error) {
            return Double.NaN;
        }
    }

    private static byte[] signature(byte[] key, String id, String timestamp, byte[] body) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            mac.update((id + "." + timestamp + ".").getBytes(StandardCharsets.UTF_8));
            String signature = "v1," + Base64.getEncoder().encodeToString(mac.doFinal(body));
            return signature.getBytes(StandardCharsets.UTF_8);
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error); // every Java has it
        }
    }

    private List<byte[]> keys() {
        List<byte[]> keys = secrets.stream().map(secret -> key(secret.strip())).toList();
        if (keys.isEmpty() || keys.stream().anyMatch(key -> key.length == 0)) {
            throw new SentinelAuthConfigException("SentinelAuth: SENTINEL_WEBHOOK_SECRET is missing or doesn't "
                + "start with whsec_. You got it when you added the webhook. You can also pass webhookSecrets().");
        }
        return keys;
    }

    private static byte[] key(String secret) {
        try {
            return secret.startsWith(PREFIX)
                ? Base64.getDecoder().decode(secret.substring(PREFIX.length()))
                : new byte[0];
        } catch (IllegalArgumentException error) {
            return new byte[0];
        }
    }
}
