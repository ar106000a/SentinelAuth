package org.sentinelauth;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Stands in for our servers and remembers what it was asked. */
public final class FakeApi implements AutoCloseable {

    public record Call(String method, URI url, Map<String, String> headers, String body) {
        String operation() {
            return method + " " + url.getPath();
        }
    }

    /** No body: 204. Status 0: the connection is lost. */
    public record Answer(int status, String body, Map<String, String> headers) {
        static Answer of(int status, String body) {
            return new Answer(status, body, Map.of());
        }

        static Answer ok(String data) {
            return of(200, "{\"success\":true,\"data\":" + data + "}");
        }

        static Answer refused(int status, String message, String code) {
            return of(status, "{\"success\":false,\"error\":{\"message\":\"" + message + "\",\"code\":\"" + code + "\"}}");
        }

        static Answer lost() {
            return of(0, "");
        }
    }

    public final List<Call> calls = new CopyOnWriteArrayList<>();
    /** What to answer next. Afterwards, {@link #usual}. */
    public final Queue<Answer> answers = new ConcurrentLinkedQueue<>();
    public volatile Function<Call, Answer> usual = call -> Answer.ok("{}");
    public volatile long delayMillis;

    private final HttpServer server;

    public FakeApi() {
        try {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        }
        server.createContext("/", this::handle);
        server.setExecutor(Executors.newCachedThreadPool(task -> {
            Thread thread = new Thread(task);
            thread.setDaemon(true);
            return thread;
        }));
        server.start();
    }

    public static FakeApi withKeys(SigningKey... keys) {
        FakeApi api = new FakeApi();
        api.publish(Stream.of(keys).map(SigningKey::jwk).toArray(String[]::new));
        return api;
    }

    public void publish(String... keys) {
        String body = Stream.of(keys).collect(Collectors.joining(",", "{\"keys\":[", "]}"));
        usual = call -> Answer.of(200, body);
    }

    public void breakDown() {
        usual = call -> Answer.of(500, "{}");
    }

    public String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    public String jwksUrl() {
        return url() + "/jwks.json";
    }

    SentinelAuth.Builder client() {
        return SentinelAuth.builder().secretKey("sk_test").jwksUrl(jwksUrl()).apiUrl(url());
    }

    private void handle(HttpExchange exchange) throws IOException {
        String sent = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        Map<String, String> headers = exchange.getRequestHeaders().entrySet().stream()
            .collect(Collectors.toMap(entry -> entry.getKey().toLowerCase(), entry -> entry.getValue().get(0)));
        Call call = new Call(exchange.getRequestMethod(), exchange.getRequestURI(), headers, sent);
        calls.add(call);
        Answer next = answers.poll();
        Answer answer = next == null ? usual.apply(call) : next;
        if (delayMillis > 0) {
            try {
                Thread.sleep(delayMillis);
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
            }
        }
        try (exchange) {
            if (answer.status() == 0) {
                return;
            }
            answer.headers().forEach(exchange.getResponseHeaders()::add);
            byte[] body = answer.body() == null ? new byte[0] : answer.body().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(answer.status(), body.length == 0 ? -1 : body.length);
            if (body.length > 0) {
                exchange.getResponseBody().write(body);
            }
        } catch (IOException gone) {
            // The client stopped waiting.
        }
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
