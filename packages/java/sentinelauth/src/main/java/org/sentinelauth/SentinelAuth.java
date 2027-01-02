package org.sentinelauth;

import java.net.http.HttpClient;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.UnaryOperator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.slf4j.LoggerFactory;

/**
 * SentinelAuth for your own backend. Make one when your server starts and share it,
 * also between threads: it keeps the keys it loaded.
 */
public final class SentinelAuth {

    private static final Pattern BEARER = Pattern.compile("Bearer +(\\S+)", Pattern.CASE_INSENSITIVE);

    private final TokenReader tokens;
    private final Users users;
    private final Risk risk;
    private final Webhooks webhooks;

    private SentinelAuth(Builder settings) {
        HttpClient http = settings.httpClient != null ? settings.httpClient : HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(Duration.ofSeconds(5))
            .build();
        Api api = new Api(http, settings.apiUrl, settings.secretKey, settings.timeout);
        tokens = new TokenReader(http, settings.jwksUrl, settings.nanoTime);
        users = new Users(api);
        risk = new Risk(api, settings.onRiskError);
        webhooks = new Webhooks(settings.webhookSecrets, settings.clock);
    }

    /**
     * With the settings from the environment: SENTINEL_JWKS_URL, SENTINEL_SECRET_KEY,
     * SENTINEL_WEBHOOK_SECRET and SENTINEL_API_URL. You need only those you use; a missing
     * one is named in an exception when it is first needed.
     */
    public static SentinelAuth create() {
        return builder().build();
    }

    /** Starts from the settings in the environment. */
    public static Builder builder() {
        return builder(System::getenv);
    }

    /** Starts from settings of these names (SENTINEL_SECRET_KEY, …) from somewhere else. */
    public static Builder builder(UnaryOperator<String> settings) {
        return new Builder(settings);
    }

    /** Empty for a token that is expired, changed or not from this app. */
    public Optional<Session> verifyToken(String token) {
        return tokens.read(token);
    }

    /**
     * Who sent this request, by its {@code Authorization: Bearer …} header. Empty if
     * nobody signed in did, or for null.
     */
    public Optional<Session> authenticate(String authorization) {
        Matcher found = BEARER.matcher(authorization == null ? "" : authorization);
        return found.matches() ? verifyToken(found.group(1)) : Optional.empty();
    }

    /** Your app's users. Needs the secret key. */
    public Users users() {
        return users;
    }

    /** For apps with a login of their own. Needs the secret key. */
    public Risk risk() {
        return risk;
    }

    /** Needs the webhook secret. */
    public Webhooks webhooks() {
        return webhooks;
    }

    /** The settings. */
    public static final class Builder {

        private String secretKey;
        private String jwksUrl;
        private List<String> webhookSecrets;
        private String apiUrl;
        private Duration timeout = Duration.ofSeconds(10);
        private Consumer<Exception> onRiskError = error ->
            LoggerFactory.getLogger(SentinelAuth.class).error("SentinelAuth risk check failed", error);
        private HttpClient httpClient;
        private Clock clock = Clock.systemUTC();
        private LongSupplier nanoTime = System::nanoTime;

        private Builder(UnaryOperator<String> settings) {
            secretKey = settings.apply("SENTINEL_SECRET_KEY");
            jwksUrl = settings.apply("SENTINEL_JWKS_URL");
            webhookSecrets = Stream.ofNullable(settings.apply("SENTINEL_WEBHOOK_SECRET")).toList();
            apiUrl = settings.apply("SENTINEL_API_URL");
        }

        /** {@code sk_…}, for users and the risk check. */
        public Builder secretKey(String secretKey) {
            this.secretKey = secretKey;
            return this;
        }

        /** For access tokens, from the dashboard. */
        public Builder jwksUrl(String jwksUrl) {
            this.jwksUrl = jwksUrl;
            return this;
        }

        /** {@code whsec_…}. Two while you replace one by another. */
        public Builder webhookSecrets(String... secrets) {
            this.webhookSecrets = Stream.of(secrets).map(one -> one == null ? "" : one).toList();
            return this;
        }

        /** For your own SentinelAuth server. */
        public Builder apiUrl(String apiUrl) {
            this.apiUrl = apiUrl;
            return this;
        }

        /** How long to wait for an answer about users. Default: 10 seconds. */
        public Builder timeout(Duration timeout) {
            this.timeout = timeout;
            return this;
        }

        /** Hears of failed risk checks. Default: the log. */
        public Builder onRiskError(Consumer<Exception> onRiskError) {
            this.onRiskError = onRiskError;
            return this;
        }

        /** Your own, for proxies. */
        public Builder httpClient(HttpClient httpClient) {
            this.httpClient = httpClient;
            return this;
        }

        Builder clock(Clock clock) {
            this.clock = clock;
            return this;
        }

        Builder nanoTime(LongSupplier nanoTime) {
            this.nanoTime = nanoTime;
            return this;
        }

        public SentinelAuth build() {
            return new SentinelAuth(this);
        }
    }
}
