package org.sentinelauth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class WebhookTest {

    private static final String SECRET = secretOf("the first secret of this app");
    private static final String NEXT_SECRET = secretOf("the second secret of this app");
    private static final String BODY = "{\"type\":\"user.created\",\"timestamp\":\"2027-01-20T09:00:00.000Z\","
        + "\"data\":{\"userId\":\"u-1\",\"email\":\"ada@example.com\",\"method\":\"password\"}}";

    private static String secretOf(String text) {
        return "whsec_" + Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8));
    }

    private static Map<String, String> signed(String secret, long secondsAgo) {
        String timestamp = String.valueOf(Instant.now().getEpochSecond() - secondsAgo);
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(Base64.getDecoder().decode(secret.substring(6)), "HmacSHA256"));
            byte[] signature = mac.doFinal(("msg_1." + timestamp + "." + BODY).getBytes(StandardCharsets.UTF_8));
            return new HashMap<>(Map.of(
                "webhook-id", "msg_1",
                "webhook-timestamp", timestamp,
                "webhook-signature", "v1," + Base64.getEncoder().encodeToString(signature)));
        } catch (java.security.GeneralSecurityException error) {
            throw new IllegalStateException(error);
        }
    }

    private static Map<String, String> signed() {
        return signed(SECRET, 0);
    }

    private static WebhookEvent verify(String body, Map<String, String> headers, String... secrets) {
        return SentinelAuth.builder().webhookSecrets(secrets.length > 0 ? secrets : new String[] {SECRET}).build()
            .webhooks().verify(body.getBytes(StandardCharsets.UTF_8), headers::get);
    }

    private static void refused(String body, Map<String, String> headers) {
        assertThrows(WebhookSignatureException.class, () -> verify(body, headers));
    }

    @Test
    void returnsTheEventWithTheIdThatTellsRepeatsApart() {
        WebhookEvent event = verify(BODY, signed());
        assertEquals("msg_1", event.id());
        assertEquals("user.created", event.type());
        assertEquals(Instant.parse("2027-01-20T09:00:00Z"), event.timestamp());
        assertEquals("ada@example.com", event.data().get("email"));
    }

    @Test
    void agreesWithTheExampleOfTheStandardWebhooksSpecification() {
        // In two parts, so that scanners don't take it for a real one.
        String secret = "whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
        Clock then = Clock.fixed(Instant.ofEpochSecond(1614265330), ZoneOffset.UTC);
        Map<String, String> headers = Map.of(
            "webhook-id", "msg_p5jXN8AQM9LWM0D4loKWxJek",
            "webhook-timestamp", "1614265330",
            "webhook-signature", "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
        assertEquals("msg_p5jXN8AQM9LWM0D4loKWxJek", SentinelAuth.builder().webhookSecrets(secret).clock(then).build()
            .webhooks().verify("{\"test\": 2432232314}".getBytes(StandardCharsets.UTF_8), headers::get).id());
    }

    @ParameterizedTest
    @CsvSource({
        "webhook-id,msg_2", "webhook-id,''", "webhook-signature,''", "webhook-signature,'v1,é'",
        "webhook-signature,'v1,a'", "webhook-signature,'v1,'", "webhook-timestamp,''", "webhook-timestamp,now",
        "webhook-timestamp,NaN", "webhook-timestamp,99999999999999999999", "webhook-timestamp,-9223372036854775808"})
    void refusesChangedHeaders(String name, String value) {
        Map<String, String> headers = signed();
        headers.put(name, value);
        refused(BODY, headers);
    }

    @Test
    void refusesWhatIsntFromUs() {
        Map<String, String> otherVersion = signed();
        otherVersion.replaceAll((name, value) -> value.replace("v1,", "v2,"));
        refused(BODY, otherVersion);
        refused(BODY.replace("u-1", "u-2"), signed());
        refused(BODY, signed(NEXT_SECRET, 0));
        refused(BODY, signed(SECRET, 360));
        refused(BODY, signed(SECRET, -360));
        refused(BODY, Map.of());
    }

    @Test
    void findsTheRightSignatureAmongSeveral() {
        Map<String, String> headers = signed();
        headers.computeIfPresent("webhook-signature", (name, value) -> "v1,AAAA v1a,xyz " + value);
        assertEquals("msg_1", verify(BODY, headers).id());
    }

    @Test
    void takesTwoSecretsWhileOneReplacesTheOther() {
        for (String secret : List.of(SECRET, NEXT_SECRET)) {
            assertEquals("msg_1", verify(BODY, signed(secret, 0), SECRET, NEXT_SECRET).id());
        }
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "abc", "whsec_", "whsec_é"})
    void asksForTheSecret(String secret) {
        SentinelAuthConfigException error =
            assertThrows(SentinelAuthConfigException.class, () -> verify(BODY, signed(), secret));
        assertTrue(error.getMessage().contains("SENTINEL_WEBHOOK_SECRET"));
    }
}
