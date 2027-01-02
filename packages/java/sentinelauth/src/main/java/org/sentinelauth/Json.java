package org.sentinelauth;

import com.nimbusds.jose.util.JSONObjectUtils;
import java.text.ParseException;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/** Reads JSON with the library that reads tokens, so that we bring no other one. */
final class Json {

    private Json() { }

    static Map<String, Object> parse(String text) throws ParseException {
        return JSONObjectUtils.parse(text);
    }

    static String write(Map<String, ?> object) {
        return JSONObjectUtils.toJSONString(object);
    }

    static String text(Map<String, Object> json, String name) {
        return json.get(name) instanceof String text ? text : null;
    }

    static boolean flag(Map<String, Object> json, String name) {
        return Boolean.TRUE.equals(json.get(name));
    }

    static Double number(Map<String, Object> json, String name) {
        return json.get(name) instanceof Number number ? number.doubleValue() : null;
    }

    static Instant instant(Map<String, Object> json, String name) {
        String text = text(json, name);
        return text == null ? null : Instant.parse(text);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> object(Map<String, Object> json, String name) {
        return json.get(name) instanceof Map<?, ?> object ? (Map<String, Object>) object : null;
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> objects(Map<String, Object> json, String name) {
        return json.get(name) instanceof List<?> list
            ? list.stream().filter(Map.class::isInstance).map(one -> (Map<String, Object>) one).toList()
            : List.of();
    }

    static List<String> texts(Map<String, Object> json, String name) {
        return json.get(name) instanceof List<?> list ? list.stream().map(String::valueOf).toList() : List.of();
    }
}
