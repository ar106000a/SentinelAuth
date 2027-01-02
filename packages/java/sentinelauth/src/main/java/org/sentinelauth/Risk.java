package org.sentinelauth;

import java.time.Duration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Consumer;
import org.sentinelauth.Api.Call;

/**
 * For apps with a login of their own. Checks and reports never throw: when something
 * fails, {@link SentinelAuth.Builder#onRiskError} hears of it and your sign-in goes on.
 */
public final class Risk {

    /** People are waiting to get in. */
    private static final Duration TIMEOUT = Duration.ofSeconds(2);

    private final Api api;
    private final Consumer<Exception> onError;

    Risk(Api api, Consumer<Exception> onError) {
        this.api = api;
        this.onError = onError;
    }

    /** After the password check. Empty when there is no answer. */
    public Optional<RiskCheck> check(SignIn signIn) {
        return check(signIn, UUID.randomUUID().toString());
    }

    /** The same, for when you repeat calls yourself: the same key counts once. */
    public Optional<RiskCheck> check(SignIn signIn, String idempotencyKey) {
        Map<String, Object> body = new HashMap<>();
        body.put("userId", signIn.userId());
        body.put("deviceId", signIn.deviceId());
        body.put("ip", signIn.ip());
        body.put("userAgent", signIn.userAgent());
        body.put("completed", signIn.completed());
        body.values().removeIf(value -> value == null);
        return quietly(new Call(
            "POST", "/api/risk/checks", body, Map.of("Idempotency-Key", idempotencyKey), true, TIMEOUT))
            .map(RiskCheck::from);
    }

    /**
     * How a sign-in ended.
     *
     * @param checkId {@link RiskCheck#id()}. Does nothing for null.
     */
    public void reportOutcome(String checkId, RiskOutcome outcome) {
        if (checkId != null) {
            quietly(Call.post(
                "/api/risk/checks/" + Users.encoded(checkId) + "/outcome",
                Map.of("outcome", outcome.name().toLowerCase(Locale.ROOT))).within(TIMEOUT));
        }
    }

    /** A wrong password. */
    public void reportFailure(String userId) {
        quietly(Call.post("/api/risk/failures", Map.of("userId", userId)).within(TIMEOUT));
    }

    /** Forgets a user you deleted. This one throws, so that you can try again. */
    public void deleteUser(String userId) {
        api.send(Call.post("/api/risk/users/delete", Map.of("userId", userId)));
    }

    private Optional<Map<String, Object>> quietly(Call call) {
        try {
            return Optional.of(api.send(call));
        } catch (RuntimeException error) {
            onError.accept(error);
            return Optional.empty();
        }
    }
}
