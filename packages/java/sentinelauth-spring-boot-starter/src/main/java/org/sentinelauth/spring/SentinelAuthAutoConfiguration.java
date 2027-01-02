package org.sentinelauth.spring;

import com.nimbusds.jwt.SignedJWT;
import java.text.ParseException;
import java.util.HashMap;
import java.util.Map;
import org.sentinelauth.SentinelAuth;
import org.sentinelauth.SentinelAuthConfigException;
import org.sentinelauth.SentinelAuthException;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.security.oauth2.server.resource.autoconfigure.OAuth2ResourceServerAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;

/**
 * Makes our access tokens the way to sign in for Spring Security, and the client a bean.
 * The settings are SENTINEL_JWKS_URL, SENTINEL_SECRET_KEY, SENTINEL_WEBHOOK_SECRET and
 * SENTINEL_API_URL, from the environment or application.properties.
 */
@AutoConfiguration(before = OAuth2ResourceServerAutoConfiguration.class)
public class SentinelAuthAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean
    SentinelAuth sentinelAuth(Environment environment) {
        return SentinelAuth.builder(environment::getProperty).build();
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
    static class Servlets {

        /** Spring Security answers 401 to everybody without a valid token, as soon as this is there. */
        @Bean
        @ConditionalOnMissingBean
        JwtDecoder sentinelAuthJwtDecoder(SentinelAuth sentinel) {
            return token -> decode(sentinel, token);
        }

        @Bean
        KeyFailureFilter sentinelAuthKeyFailureFilter() {
            return new KeyFailureFilter();
        }
    }

    private static Jwt decode(SentinelAuth sentinel, String token) {
        try {
            if (sentinel.verifyToken(token).isEmpty()) {
                throw new BadJwtException("The access token is expired, changed or not from this app.");
            }
            SignedJWT jwt = SignedJWT.parse(token);
            Map<String, Object> claims = new HashMap<>(jwt.getJWTClaimsSet().getClaims());
            // Spring wants these as Instant.
            claims.replaceAll((name, value) -> value instanceof java.util.Date date ? date.toInstant() : value);
            return Jwt.withTokenValue(token)
                .headers(headers -> headers.putAll(jwt.getHeader().toJSONObject()))
                .claims(all -> all.putAll(claims))
                .build();
        } catch (SentinelAuthException | SentinelAuthConfigException error) {
            // Not a BadJwtException, which would be a 401: it says nothing about the person calling.
            throw new JwtException(error.getMessage(), error);
        } catch (ParseException error) {
            throw new BadJwtException(error.getMessage(), error);
        }
    }
}
