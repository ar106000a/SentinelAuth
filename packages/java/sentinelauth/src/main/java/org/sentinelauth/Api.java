package org.sentinelauth;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.text.ParseException;
import java.time.Duration;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Sends requests to the API and reads its answers. */
final class Api {

    /**
     * One request.
     *
     * @param repeatable doing it twice is the same as doing it once
     * @param timeout null for the usual one
     */
    record Call(
        String method,
        String path,
        Map<String, ?> body,
        Map<String, String> headers,
        boolean repeatable,
        Duration timeout) {

        static Call of(String method, String path) {
            return new Call(method, path, null, Map.of(), method.equals("GET"), null);
        }

        static Call post(String path, Map<String, ?> body) {
            return new Call("POST", path, body, Map.of(), false, null);
        }

        Call within(Duration timeout) {
            return new Call(method, path, body, headers, repeatable, timeout);
        }
    }

    private static final String USER_AGENT = "sentinelauth-java/"
        + Objects.requireNonNullElse(Api.class.getPackage().getImplementationVersion(), "0");

    private final HttpClient http;
    private final String apiUrl;
    private final String secretKey;
    private final Duration timeout;

    Api(HttpClient http, String apiUrl, String secretKey, Duration timeout) {
        this.http = http;
        String url = apiUrl == null || apiUrl.isBlank() ? "https://api.sentinelauth.org" : apiUrl.strip();
        this.apiUrl = url.replaceAll("/+$", "");
        this.secretKey = secretKey == null ? "" : secretKey.strip();
        this.timeout = timeout;
    }

    /** What is in {@code data}; empty for an answer without a body. */
    Map<String, Object> send(Call call) {
        HttpRequest request = request(call);
        Duration limit = call.timeout() == null ? timeout : call.timeout();
        try {
            try {
                return read(fetch(http, request, limit));
            } catch (HttpTimeoutException error) {
                throw error; // whoever waits has waited long enough
            } catch (IOException error) {
                if (!call.repeatable()) {
                    throw error;
                }
                return read(fetch(http, request, limit));
            }
        } catch (HttpTimeoutException error) {
            throw noConnection("SentinelAuth didn't answer in time.", error);
        } catch (IOException error) {
            throw noConnection("SentinelAuth couldn't be reached.", error);
        }
    }

    /** Within this time as a whole. HttpClient's own timeout ends with the headers. */
    static HttpResponse<String> fetch(HttpClient http, HttpRequest request, Duration limit) throws IOException {
        CompletableFuture<HttpResponse<String>> answer =
            http.sendAsync(request, HttpResponse.BodyHandlers.ofString());
        try {
            return answer.get(limit.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException error) {
            answer.cancel(true);
            throw new HttpTimeoutException("No answer within " + limit);
        } catch (InterruptedException error) {
            answer.cancel(true);
            Thread.currentThread().interrupt();
            throw noConnection("Interrupted while waiting for SentinelAuth.", error);
        } catch (ExecutionException error) {
            throw error.getCause() instanceof IOException cause ? cause : new IOException(error.getCause());
        }
    }

    private HttpRequest request(Call call) {
        // Checked at the first call: an app that only checks tokens needs no key.
        if (secretKey.isEmpty()) {
            throw new SentinelAuthConfigException("SentinelAuth: the secret key is missing. "
                + "Set SENTINEL_SECRET_KEY on your server, or pass secretKey().");
        }
        if (secretKey.startsWith("pk_")) {
            throw new SentinelAuthConfigException("SentinelAuth: this is the publishable key (pk_…). "
                + "Your server needs the secret key (sk_…).");
        }
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(apiUrl + call.path()))
            .header("Authorization", "Bearer " + secretKey)
            .header("User-Agent", USER_AGENT);
        call.headers().forEach(request::header);
        if (call.body() == null) {
            return request.method(call.method(), HttpRequest.BodyPublishers.noBody()).build();
        }
        return request
            .header("Content-Type", "application/json")
            .method(call.method(), HttpRequest.BodyPublishers.ofString(Json.write(call.body())))
            .build();
    }

    private static Map<String, Object> read(HttpResponse<String> answer) {
        int status = answer.statusCode();
        if (status == 204) {
            return Map.of();
        }
        Map<String, Object> body;
        try {
            body = Json.parse(answer.body());
        } catch (ParseException error) {
            throw unexpected(status, error);
        }
        Map<String, Object> data = Json.object(body, "data");
        if (status >= 200 && status < 300 && data != null && !data.isEmpty()) {
            return data;
        }
        Map<String, Object> error = Json.object(body, "error");
        if (error == null || Json.text(error, "code") == null) {
            throw unexpected(status, null);
        }
        Duration wait = answer.headers().firstValue("retry-after")
            .filter(text -> text.matches("\\d{1,9}"))
            .map(text -> Duration.ofSeconds(Long.parseLong(text)))
            .orElse(null);
        throw new SentinelAuthException(
            Json.text(error, "message"), status, Json.text(error, "code"), wait, null);
    }

    private static SentinelAuthException unexpected(int status, Throwable cause) {
        return new SentinelAuthException(
            "SentinelAuth answered with status " + status + ".", status, "UNEXPECTED_ANSWER", null, cause);
    }

    private static SentinelAuthException noConnection(String message, Throwable cause) {
        return new SentinelAuthException(message, 0, "NO_CONNECTION", null, cause);
    }
}
