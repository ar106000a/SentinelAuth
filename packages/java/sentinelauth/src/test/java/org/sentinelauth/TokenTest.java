package org.sentinelauth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.util.Base64URL;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class TokenTest {

    private static final SigningKey MINE = SigningKey.named("a");
    private static final SigningKey OTHER = SigningKey.named("b");

    private final FakeApi api = FakeApi.withKeys(MINE);

    @AfterEach
    void stop() {
        api.close();
    }

    private static String part(String json) {
        return Base64URL.encode(json).toString();
    }

    @Test
    void saysWhoseTokenItIs() {
        String token = MINE.token();
        Session session = api.client().build().verifyToken(token).orElseThrow();
        assertEquals(new Session.User("u-1", "ada@example.com", true), session.user());
        assertEquals("s-1", session.sessionId());
        assertEquals(token, session.token());
        assertTrue(session.expiresAt().isAfter(Instant.now().plusSeconds(880)));
        assertFalse(session.toString().contains(token));
    }

    @Test
    void refusesEverythingThatIsntAGoodTokenOfThisApp() throws Exception {
        String[] parts = MINE.token().split("\\.");
        // Signed with the public key, as if it were a shared password.
        String hs = part("{\"alg\":\"HS256\",\"kid\":\"a\"}") + "." + parts[1];
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(MINE.key().getModulus().toString().getBytes(), "HmacSHA256"));
        String forged = part("{\"sub\":\"u-2\",\"iss\":\"sentinelauth\",\"exp\":9999999999}");
        Map<String, String> bad = new LinkedHashMap<>();
        bad.put("nothing", null);
        bad.put("empty", "");
        bad.put("not a token", "abc");
        bad.put("dots", "..");
        bad.put("not ASCII", "é.é.é");
        bad.put("expired", MINE.token(-60, claims -> { }));
        bad.put("another app's", OTHER.token());
        bad.put("another key under our name", SigningKey.named("a").token());
        bad.put("another issuer's", MINE.token(900, claims -> claims.issuer("someone-else")));
        bad.put("without an end", MINE.token(900, claims -> claims.expirationTime(null)));
        bad.put("without a user", MINE.token(900, claims -> claims.subject(null)));
        bad.put("changed", parts[0] + "." + forged + "." + parts[2]);
        bad.put("unsigned", part("{\"alg\":\"none\",\"kid\":\"a\"}") + "." + parts[1] + ".");
        bad.put("confused", hs + "." + Base64URL.encode(mac.doFinal(hs.getBytes())));
        bad.put("strange key ID", part("{\"alg\":\"RS256\",\"kid\":[\"a\"]}") + "." + parts[1] + "." + parts[2]);
        SentinelAuth sentinel = api.client().build();
        bad.forEach((what, token) -> assertTrue(sentinel.verifyToken(token).isEmpty(), what));
        assertTrue(sentinel.verifyToken(MINE.token()).isPresent());
    }

    @Test
    void throwsWhenTheKeysCantBeLoaded() {
        for (FakeApi.Answer answer : List.of(
            FakeApi.Answer.of(500, "{}"), FakeApi.Answer.of(200, "<html>"), FakeApi.Answer.lost())) {
            api.usual = call -> answer;
            SentinelAuthException error = assertThrows(
                SentinelAuthException.class, () -> api.client().build().verifyToken(MINE.token()));
            assertEquals("NO_KEYS", error.code());
        }
    }

    private static <T> List<Future<T>> together(Callable<T> task) throws InterruptedException {
        ExecutorService threads = Executors.newFixedThreadPool(8);
        try {
            return threads.invokeAll(java.util.Collections.nCopies(8, task));
        } finally {
            threads.shutdown();
        }
    }

    @Test
    void loadsTheKeysOnceForManyTokens() throws Exception {
        api.delayMillis = 50;
        SentinelAuth sentinel = api.client().build();
        String token = MINE.token();
        for (Future<Boolean> one : together(() -> sentinel.verifyToken(token).isPresent())) {
            assertTrue(one.get());
        }
        assertEquals(1, api.calls.size());
    }

    @Test
    void waitingRequestsShareAFailureInsteadOfTryingOneByOne() throws Exception {
        api.breakDown();
        api.delayMillis = 100;
        SentinelAuth sentinel = api.client().build();
        String token = MINE.token();
        List<Throwable> failures = new ArrayList<>();
        for (Future<Boolean> one : together(() -> sentinel.verifyToken(token).isPresent())) {
            failures.add(assertThrows(java.util.concurrent.ExecutionException.class, one::get).getCause());
        }
        assertTrue(failures.stream().allMatch(SentinelAuthException.class::isInstance));
        assertTrue(api.calls.size() <= 2, "asked " + api.calls.size() + " times");
    }

    @Test
    void followsANewSigningKeyAndForgetsTheOldOne() {
        AtomicLong nanos = new AtomicLong(1);
        SentinelAuth sentinel = api.client().nanoTime(nanos::get).build();
        assertTrue(sentinel.verifyToken(MINE.token()).isPresent());
        api.publish(OTHER.jwk());
        // Strangers' key IDs must not make us load again and again.
        assertTrue(sentinel.verifyToken(OTHER.token()).isEmpty());
        assertEquals(1, api.calls.size());
        nanos.addAndGet(31_000_000_000L);
        assertTrue(sentinel.verifyToken(OTHER.token()).isPresent());
        assertTrue(sentinel.verifyToken(MINE.token()).isEmpty());
    }

    @Test
    void oldKeysEndEvenWhenNobodyUsesTheNewOne() {
        AtomicLong nanos = new AtomicLong(1);
        SentinelAuth sentinel = api.client().nanoTime(nanos::get).build();
        assertTrue(sentinel.verifyToken(MINE.token()).isPresent());
        api.publish(OTHER.jwk());
        nanos.addAndGet(601_000_000_000L);
        assertTrue(sentinel.verifyToken(MINE.token()).isEmpty());
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "not an address", "https://"})
    void saysWhichSettingIsMissing(String url) {
        SentinelAuth sentinel = api.client().jwksUrl(url).build();
        SentinelAuthConfigException error =
            assertThrows(SentinelAuthConfigException.class, () -> sentinel.verifyToken("x"));
        assertTrue(error.getMessage().contains("SENTINEL_JWKS_URL"));
    }

    @Test
    void readsTheHeader() {
        SentinelAuth sentinel = api.client().build();
        String token = MINE.token();
        for (String good : List.of("Bearer " + token, "bearer " + token, "Bearer  " + token)) {
            assertEquals("u-1", sentinel.authenticate(good).orElseThrow().user().id());
        }
        for (String bad : List.of("", "Bearer", "Bearer ", token, "Basic " + token, "Bearer " + token + " x")) {
            assertTrue(sentinel.authenticate(bad).isEmpty(), bad);
        }
        assertTrue(sentinel.authenticate(null).isEmpty());
    }

    @Test
    void takesOnlyRsaKeysFromTheKeyServer() throws JOSEException {
        api.publish("{\"kty\":\"new\",\"kid\":\"z\"}", MINE.jwk());
        assertTrue(api.client().build().verifyToken(MINE.token()).isPresent());
    }
}
