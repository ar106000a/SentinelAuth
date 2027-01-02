package org.sentinelauth;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.KeyUse;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.time.Instant;
import java.util.Date;
import java.util.function.Consumer;

/** An app's signing key, and tokens signed with it. */
public record SigningKey(RSAKey key) {

    public static SigningKey named(String kid) {
        try {
            return new SigningKey(new RSAKeyGenerator(2048)
                .keyID(kid).algorithm(JWSAlgorithm.RS256).keyUse(KeyUse.SIGNATURE).generate());
        } catch (JOSEException error) {
            throw new IllegalStateException(error);
        }
    }

    /** An access token as the API makes them. */
    public String token() {
        return token(900, claims -> { });
    }

    public String token(long secondsLeft, Consumer<JWTClaimsSet.Builder> change) {
        Instant now = Instant.now();
        JWTClaimsSet.Builder claims = new JWTClaimsSet.Builder()
            .subject("u-1")
            .issuer("sentinelauth")
            .issueTime(Date.from(now.plusSeconds(60))) // our clock may be ahead of yours
            .expirationTime(Date.from(now.plusSeconds(secondsLeft)))
            .claim("tenantId", "t-1")
            .claim("email", "ada@example.com")
            .claim("isVerified", true)
            .claim("sessionId", "s-1");
        change.accept(claims);
        SignedJWT token = new SignedJWT(
            new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(key.getKeyID()).build(), claims.build());
        try {
            token.sign(new RSASSASigner(key));
        } catch (JOSEException error) {
            throw new IllegalStateException(error);
        }
        return token.serialize();
    }

    public String jwk() {
        return key.toPublicJWK().toJSONString();
    }
}
