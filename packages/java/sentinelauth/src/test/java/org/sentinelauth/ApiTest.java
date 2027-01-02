package org.sentinelauth;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.nimbusds.jose.util.JSONObjectUtils;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.sentinelauth.FakeApi.Answer;

class ApiTest {

    private static final String ID = "0b9f7c0e-5d0e-4c53-a0c4-8f7f0c2f3f55";
    private static final String SESSION = "3f0c1f0e-7a53-4f0e-9d55-0d3c1a1b8c11";
    private static final String USER = "{\"id\":\"" + ID + "\",\"email\":\"ada@example.com\",\"isVerified\":true,"
        + "\"mfaEnabled\":false,\"blocked\":false,\"frozen\":false,\"lastLoginAt\":null,"
        + "\"createdAt\":\"2027-01-20T09:00:00.000Z\",\"somethingNew\":1}";
    private static final String CHECK = "{\"id\":\"" + ID + "\",\"score\":0.5,\"status\":\"scored\","
        + "\"signals\":[\"new_device\"],\"history\":\"short\",\"missing\":[],\"modelVersion\":\"3\"}";
    private static final SignIn SIGN_IN = new SignIn("42", "q7Jw2nT0cV5xRk9B", "1.1.1.1");

    private final FakeApi api = new FakeApi();

    @BeforeEach
    void answer() {
        api.usual = call -> {
            String path = call.url().getPath();
            if (path.startsWith("/api/risk/")) {
                return path.endsWith("/checks") ? Answer.ok(CHECK) : Answer.of(204, null);
            }
            if (path.equals("/api/users")) {
                return Answer.ok("{\"users\":[" + USER + "],\"nextCursor\":null}");
            }
            if (path.endsWith("/sessions")) {
                return Answer.ok(call.method().equals("GET")
                    ? "{\"sessions\":[{\"id\":\"" + SESSION + "\",\"device\":\"Chrome\",\"ipAddress\":null,"
                        + "\"createdAt\":\"2027-01-20T09:00:00Z\",\"lastUsedAt\":null}]}"
                    : "{\"ended\":2}");
            }
            return Answer.ok(USER);
        };
    }

    @AfterEach
    void stop() {
        api.close();
    }

    private Users users() {
        return api.client().build().users();
    }

    private Risk risk() {
        return api.client().build().risk();
    }

    /** api/openapi.json, at the end of these names. */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> spec(String... names) throws Exception {
        Map<String, Object> at = JSONObjectUtils.parse(Files.readString(Path.of("../../../api/openapi.json")));
        for (String name : names) {
            at = (Map<String, Object>) at.get(name);
        }
        return at;
    }

    @Test
    void callsEveryOperationOfTheServerApi() throws Exception {
        SentinelAuth sentinel = api.client().build();
        sentinel.users().list();
        sentinel.users().get(ID);
        sentinel.users().delete(ID);
        sentinel.users().block(ID);
        sentinel.users().unblock(ID);
        assertEquals("Chrome", sentinel.users().listSessions(ID).get(0).device());
        sentinel.users().endSession(ID, SESSION);
        assertEquals(2, sentinel.users().endAllSessions(ID));
        assertTrue(sentinel.risk().check(SIGN_IN).isPresent());
        sentinel.risk().reportOutcome(ID, RiskOutcome.COMPLETED);
        sentinel.risk().reportFailure("42");
        sentinel.risk().deleteUser("42");

        List<String> called = api.calls.stream()
            .map(call -> call.operation()
                .replace("sessions/" + SESSION, "sessions/{sessionId}").replace(ID, "{id}"))
            .sorted().toList();
        List<String> described = new ArrayList<>();
        for (String path : spec("paths").keySet()) {
            for (String method : spec("paths", path).keySet()) {
                described.add(method.toUpperCase() + " " + path);
            }
        }
        assertEquals(described.stream().sorted().toList(), called);
    }

    @Test
    void answersHaveTheFieldsOfTheApi() throws Exception {
        for (Map.Entry<Class<?>, String> model : Map.<Class<?>, String>of(
            User.class, "User", UserSession.class, "Session", RiskCheck.class, "RiskCheck").entrySet()) {
            Set<String> known = Arrays.stream(model.getKey().getRecordComponents())
                .map(RecordComponent::getName).collect(Collectors.toCollection(TreeSet::new));
            assertEquals(new TreeSet<>(
                spec("components", "schemas", model.getValue(), "properties").keySet()), known);
        }
    }

    @Test
    void readsTheAnswers() {
        assertEquals(
            new User(ID, "ada@example.com", true, false, false, false, null, Instant.parse("2027-01-20T09:00:00Z")),
            users().get(ID));
        assertEquals(
            new RiskCheck(ID, 0.5, "scored", List.of("new_device"), "short", List.of(), "3"),
            risk().check(SIGN_IN).orElseThrow());
        api.answers.add(Answer.ok(CHECK.replace("0.5", "1")));
        assertEquals(1.0, risk().check(SIGN_IN).orElseThrow().score());
        api.answers.add(Answer.ok(CHECK.replace("0.5", "null")));
        assertEquals(null, risk().check(SIGN_IN).orElseThrow().score());
    }

    @Test
    void sendsTheSecretKeyAndTheFilters() {
        assertEquals(ID, users().findByEmail("a+b@example.com").orElseThrow().id());
        FakeApi.Call call = api.calls.get(0);
        assertEquals("email=a%2Bb%40example.com&limit=1", call.url().getRawQuery());
        assertEquals("Bearer sk_test", call.headers().get("authorization"));
        assertTrue(call.headers().get("user-agent").matches("sentinelauth-java/\\d.*"));
        api.answers.add(Answer.ok("{\"users\":[],\"nextCursor\":null}"));
        assertTrue(users().findByEmail("ada@example.com").isEmpty());
    }

    @Test
    void goesThroughAllPagesAndNoFurtherThanNeeded() {
        String full = "{\"users\":[" + USER + "," + USER + "],\"nextCursor\":\"next\"}";
        api.answers.add(Answer.ok(full));
        assertEquals(3, users().all().count());
        assertEquals("limit=100", api.calls.get(0).url().getRawQuery());
        assertEquals("limit=100&cursor=next", api.calls.get(1).url().getRawQuery());

        api.calls.clear();
        api.answers.add(Answer.ok(full));
        assertTrue(users().all().findFirst().isPresent());
        assertEquals(1, api.calls.size());
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", ".", "..", "../risk/failures", "a/b", "?x", ID + "\n"})
    void neverSendsAnIdThatCouldChangeTheAddress(String bad) {
        SentinelAuthException error = assertThrows(SentinelAuthException.class, () -> users().delete(bad));
        assertEquals(404, error.status());
        assertEquals("NOT_FOUND", error.code());
        assertThrows(SentinelAuthException.class, () -> users().endSession(ID, bad));
        assertTrue(api.calls.isEmpty());
    }

    @Test
    void throwsWhatTheApiSays() {
        Answer refused = Answer.refused(429, "Too many", "RATE_LIMITED");
        api.answers.add(new Answer(429, refused.body(), Map.of("Retry-After", "7")));
        SentinelAuthException error = assertThrows(SentinelAuthException.class, () -> users().block(ID));
        assertEquals("Too many", error.getMessage());
        assertEquals(429, error.status());
        assertEquals("RATE_LIMITED", error.code());
        assertEquals(Duration.ofSeconds(7), error.retryAfter().orElseThrow());
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "502|<html>", "200|<html>", "200|[]", "200|{\"data\":[]}", "200|{\"data\":{}}", "500|{\"error\":\"x\"}"})
    void understandsAnAnswerThatIsntOurs(int status, String body) {
        api.answers.add(Answer.of(status, body));
        SentinelAuthException error = assertThrows(SentinelAuthException.class, () -> users().block(ID));
        assertEquals(status, error.status());
        assertEquals("UNEXPECTED_ANSWER", error.code());
    }

    @Test
    void readsAgainAfterALostConnectionButDoesntDeleteAgain() {
        api.answers.add(Answer.lost());
        assertEquals(ID, users().get(ID).id());
        assertEquals(2, api.calls.size());

        api.calls.clear();
        api.answers.add(Answer.lost());
        SentinelAuthException error = assertThrows(SentinelAuthException.class, () -> users().delete(ID));
        assertEquals(0, error.status());
        assertEquals("NO_CONNECTION", error.code());
        assertEquals(1, api.calls.size());
    }

    @Test
    void givesUpOnAServerThatDoesntAnswer() {
        api.delayMillis = 2000;
        Users users = api.client().timeout(Duration.ofMillis(100)).build().users();
        SentinelAuthException error = assertThrows(SentinelAuthException.class, () -> users.get(ID));
        assertEquals("NO_CONNECTION", error.code());
        assertTrue(error.getMessage().contains("in time"));
        assertEquals(1, api.calls.size());
    }

    @Test
    void stopsWhenTheThreadIsInterrupted() {
        Thread.currentThread().interrupt();
        assertThrows(SentinelAuthException.class, () -> users().get(ID));
        assertTrue(Thread.interrupted(), "the thread still knows");
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "pk_test"})
    void asksForAMissingOrWrongSecretKey(String key) {
        Users users = api.client().secretKey(key).build().users();
        SentinelAuthConfigException error = assertThrows(SentinelAuthConfigException.class, () -> users.get(ID));
        assertTrue(error.getMessage().contains("secret key"));
    }

    @Test
    void takesSettingsWithSpacesAndSlashes() {
        api.client().secretKey(" sk_env ").apiUrl(" " + api.url() + "/ ").build().users().get(ID);
        assertEquals("/api/users/" + ID, api.calls.get(0).url().getPath());
        assertEquals("Bearer sk_env", api.calls.get(0).headers().get("authorization"));
    }

    @Test
    void readsTheEnvironment() {
        Map<String, String> env = Map.of(
            "SENTINEL_SECRET_KEY", "sk_env", "SENTINEL_API_URL", api.url(), "SENTINEL_JWKS_URL", "x");
        SentinelAuth.builder(env::get).build().users().get(ID);
        assertEquals("Bearer sk_env", api.calls.get(0).headers().get("authorization"));
    }

    @Test
    void riskNeverStandsInTheWayOfASignIn() {
        List<Exception> heard = new ArrayList<>();
        Risk risk = api.client().onRiskError(heard::add).build().risk();
        api.answers.add(Answer.lost());
        api.answers.add(Answer.lost());
        assertTrue(risk.check(SIGN_IN).isEmpty());
        for (int i = 0; i < 3; i++) {
            api.answers.add(Answer.refused(401, "No", "X"));
        }
        assertTrue(risk.check(SIGN_IN).isEmpty());
        risk.reportOutcome(ID, RiskOutcome.COMPLETED);
        risk.reportFailure("42");
        assertTrue(api.client().secretKey(null).onRiskError(heard::add).build().risk().check(SIGN_IN).isEmpty());
        assertEquals(5, heard.size());
        // Without a listener, it goes to the log.
        api.answers.add(Answer.refused(401, "No", "X"));
        assertDoesNotThrow(() -> risk().check(SIGN_IN));
    }

    @Test
    void asksTwiceWithTheSameKeySoThatItCountsOnce() throws Exception {
        api.answers.add(Answer.lost());
        assertTrue(risk().check(SIGN_IN).isPresent());
        List<String> keys = api.calls.stream().map(call -> call.headers().get("idempotency-key")).toList();
        assertEquals(2, keys.size());
        assertEquals(keys.get(0), keys.get(1));
        assertTrue(keys.get(0).length() >= 16);
        assertEquals(
            Map.of("userId", "42", "deviceId", "q7Jw2nT0cV5xRk9B", "ip", "1.1.1.1"),
            JSONObjectUtils.parse(api.calls.get(0).body()));
    }

    @Test
    void sendsTheOptionalFields() throws Exception {
        risk().check(SIGN_IN.withUserAgent("curl").withCompleted(true), "k".repeat(16));
        assertEquals(
            new TreeSet<>(spec("paths", "/api/risk/checks", "post", "requestBody", "content", "application/json",
                "schema", "properties").keySet()),
            new TreeSet<>(JSONObjectUtils.parse(api.calls.get(0).body()).keySet()));
        assertEquals("k".repeat(16), api.calls.get(0).headers().get("idempotency-key"));
    }

    @Test
    void namesTheOutcomesAsTheApiDoes() throws Exception {
        String described = spec("paths", "/api/risk/checks/{id}/outcome", "post", "requestBody").toString();
        for (RiskOutcome outcome : RiskOutcome.values()) {
            api.calls.clear();
            risk().reportOutcome(ID, outcome);
            Object sent = JSONObjectUtils.parse(api.calls.get(0).body()).get("outcome");
            assertTrue(described.contains(sent.toString()), sent.toString());
        }
    }

    @Test
    void doesNothingForACheckWithoutAnId() {
        risk().reportOutcome(null, RiskOutcome.COMPLETED);
        assertTrue(api.calls.isEmpty());
    }

    @Test
    void throwsWhenAUserCouldntBeForgotten() {
        api.answers.add(Answer.refused(500, "No", "X"));
        assertThrows(SentinelAuthException.class, () -> risk().deleteUser("42"));
    }

    @Test
    void secretsArentPrinted() {
        SentinelAuth sentinel = api.client().webhookSecrets("whsec_c2VjcmV0").build();
        assertFalse((sentinel + "" + sentinel.users() + sentinel.webhooks()).matches(".*(sk_|whsec).*"));
    }
}
