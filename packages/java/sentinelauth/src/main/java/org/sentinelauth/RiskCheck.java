package org.sentinelauth;

import java.util.List;
import java.util.Map;

/**
 * How risky a sign-in looks.
 *
 * @param id for {@link Risk#reportOutcome}. Null when this month's checks are used up.
 * @param score 0 to 1, higher is riskier, or null. It isn't a probability.
 * @param status {@code scored}, or why there is no score: {@code no_history},
 *     {@code engine_unavailable}, {@code limit_reached}
 * @param signals what was unusual, such as {@code new_device}. Don't show it to the person
 *     signing in.
 * @param history how well we know the user: {@code none}, {@code short} or {@code enough}
 * @param missing what we couldn't look at, such as {@code location}
 * @param modelVersion may be null
 */
public record RiskCheck(
    String id,
    Double score,
    String status,
    List<String> signals,
    String history,
    List<String> missing,
    String modelVersion) {

    static RiskCheck from(Map<String, Object> json) {
        return new RiskCheck(
            Json.text(json, "id"),
            Json.number(json, "score"),
            Json.text(json, "status"),
            Json.texts(json, "signals"),
            Json.text(json, "history"),
            Json.texts(json, "missing"),
            Json.text(json, "modelVersion"));
    }
}
