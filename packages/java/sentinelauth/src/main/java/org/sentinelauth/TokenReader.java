package org.sentinelauth;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.nimbusds.jwt.proc.BadJWTException;
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier;
import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.text.ParseException;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.LongSupplier;

/**
 * Checks tokens with the app's public keys. The key set belongs to one app, so other
 * apps' tokens don't pass.
 */
final class TokenReader {

    /** How long keys count. After that, a key you rolled is refused. */
    private static final Duration MAX_AGE = Duration.ofMinutes(10);
    /** Between two loads for a key ID we don't know: anyone can invent those. */
    private static final Duration COOLDOWN = Duration.ofSeconds(30);
    private static final Duration LOAD_TIMEOUT = Duration.ofSeconds(5);

    private static final DefaultJWTClaimsVerifier<?> CLAIMS = new DefaultJWTClaimsVerifier<>(
        new JWTClaimsSet.Builder().issuer("sentinelauth").build(), Set.of("sub", "exp"));

    static {
        CLAIMS.setMaxClockSkew(5);
    }

    private record Keys(Map<String, RSAKey> byId, long loadedAt) { }

    private final HttpClient http;
    private final String jwksUrl;
    private final LongSupplier nanoTime;
    // Not `synchronized`, which would hold on to the carrier of a virtual thread.
    private final ReentrantLock lock = new ReentrantLock();
    private volatile Keys keys;
    private volatile int failures;

    TokenReader(HttpClient http, String jwksUrl, LongSupplier nanoTime) {
        this.http = http;
        this.jwksUrl = jwksUrl;
        this.nanoTime = nanoTime;
    }

    Optional<Session> read(String token) {
        URI url = url();
        SignedJWT jwt;
        try {
            jwt = SignedJWT.parse(token == null ? "" : token);
        } catch (ParseException error) {
            return Optional.empty();
        }
        String kid = jwt.getHeader().getKeyID();
        if (kid == null || !JWSAlgorithm.RS256.equals(jwt.getHeader().getAlgorithm())) {
            return Optional.empty();
        }
        RSAKey key = key(url, kid);
        try {
            if (key == null || !jwt.verify(new RSASSAVerifier(key))) {
                return Optional.empty();
            }
            JWTClaimsSet claims = jwt.getJWTClaimsSet();
            CLAIMS.verify(claims, null);
            if (claims.getSubject().isEmpty()) {
                return Optional.empty();
            }
            return Optional.of(new Session(
                new Session.User(
                    claims.getSubject(),
                    claims.getStringClaim("email"),
                    Boolean.TRUE.equals(claims.getBooleanClaim("isVerified"))),
                claims.getStringClaim("sessionId"),
                token,
                claims.getExpirationTime().toInstant()));
        } catch (JOSEException | ParseException | BadJWTException error) {
            return Optional.empty();
        }
    }

    private RSAKey key(URI url, String kid) {
        if (mustLoad(kid)) {
            int seen = failures;
            lock.lock();
            try {
                if (failures != seen) { // it failed while we waited
                    throw noKeys(null);
                }
                if (mustLoad(kid)) {
                    keys = load(url);
                }
            } finally {
                lock.unlock();
            }
        }
        return keys.byId().get(kid);
    }

    private boolean mustLoad(String kid) {
        Keys known = keys;
        if (known == null) {
            return true;
        }
        Duration limit = known.byId().containsKey(kid) ? MAX_AGE : COOLDOWN;
        return nanoTime.getAsLong() - known.loadedAt() > limit.toNanos();
    }

    private Keys load(URI url) {
        try {
            HttpResponse<String> answer = Api.fetch(http, HttpRequest.newBuilder(url).build(), LOAD_TIMEOUT);
            Map<String, Object> body = Json.parse(answer.body());
            if (answer.statusCode() != 200 || !body.containsKey("keys")) {
                throw new IOException("Status " + answer.statusCode() + " from " + url);
            }
            Map<String, RSAKey> byId = new HashMap<>();
            for (Map<String, Object> jwk : Json.objects(body, "keys")) {
                if ("RSA".equals(jwk.get("kty")) && jwk.get("kid") != null) {
                    RSAKey key = RSAKey.parse(jwk);
                    byId.put(key.getKeyID(), key);
                }
            }
            return new Keys(byId, nanoTime.getAsLong());
        } catch (IOException | ParseException | SentinelAuthException error) {
            failures++;
            throw noKeys(error);
        }
    }

    private URI url() {
        try {
            URI url = new URI(Objects.requireNonNullElse(jwksUrl, "").strip());
            if (url.getHost() != null && Set.of("http", "https").contains(url.getScheme())) {
                return url;
            }
        } catch (URISyntaxException error) {
            // Said below.
        }
        throw new SentinelAuthConfigException("SentinelAuth: SENTINEL_JWKS_URL is missing or not an address. "
            + "Copy it from API keys in the dashboard, or pass jwksUrl().");
    }

    private static SentinelAuthException noKeys(Throwable cause) {
        return new SentinelAuthException(
            "SentinelAuth: couldn't load the keys that access tokens are checked with.", 0, "NO_KEYS", null, cause);
    }
}
