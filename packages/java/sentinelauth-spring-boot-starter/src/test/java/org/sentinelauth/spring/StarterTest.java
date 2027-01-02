package org.sentinelauth.spring;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.sentinelauth.FakeApi;
import org.sentinelauth.SentinelAuth;
import org.sentinelauth.SigningKey;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

class StarterTest {

    private static final SigningKey MINE = SigningKey.named("a");
    private static final SigningKey OTHER = SigningKey.named("b");

    private final FakeApi api = FakeApi.withKeys(MINE);
    private ConfigurableApplicationContext app;

    @AfterEach
    void stop() {
        if (app != null) {
            app.close();
        }
        api.close();
    }

    @SpringBootConfiguration
    @EnableAutoConfiguration
    @Import(Routes.class)
    static class App { }

    @RestController
    static class Routes {
        @GetMapping("/me")
        Map<String, Object> me(@AuthenticationPrincipal Jwt user) {
            return Map.of("id", user.getSubject(), "verified", user.getClaimAsBoolean("isVerified"));
        }

        @GetMapping("/public/hello")
        String hello() {
            return "hello";
        }
    }

    static class SomeOpen {
        @Bean
        SecurityFilterChain security(HttpSecurity http) throws Exception {
            return http
                .authorizeHttpRequests(requests -> requests
                    .requestMatchers("/public/**").permitAll()
                    .anyRequest().authenticated())
                .oauth2ResourceServer(server -> server.jwt(Customizer.withDefaults()))
                .build();
        }
    }

    private void start(String jwksUrl, Class<?>... more) {
        SpringApplicationBuilder builder = new SpringApplicationBuilder(App.class).sources(more)
            .properties("server.port=0", "SENTINEL_SECRET_KEY=sk_test", "SENTINEL_API_URL=" + api.url());
        if (jwksUrl != null) {
            builder.properties("SENTINEL_JWKS_URL=" + jwksUrl);
        }
        app = builder.run();
    }

    private HttpResponse<String> get(String path, String authorization) throws Exception {
        int port = ((WebServerApplicationContext) app).getWebServer().getPort();
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
        if (authorization != null) {
            request.header("Authorization", authorization);
        }
        return HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void letsSignedInUsersThroughAndNobodyElse() throws Exception {
        start(api.jwksUrl());
        HttpResponse<String> good = get("/me", "Bearer " + MINE.token());
        assertThat(good.statusCode()).isEqualTo(200);
        assertThat(good.body()).contains("\"id\":\"u-1\"", "\"verified\":true");
        for (String header : new String[] {
            null, "Bearer abc", "Bearer " + MINE.token(-60, claims -> { }), "Bearer " + OTHER.token()}) {
            HttpResponse<String> bad = get("/me", header);
            assertThat(bad.statusCode()).as(header).isEqualTo(401);
            assertThat(bad.headers().firstValue("WWW-Authenticate")).get().asString().startsWith("Bearer");
        }
        assertThat(app.getBean(SentinelAuth.class)).isNotNull();
    }

    @Test
    void worksWithTheAppsOwnRules() throws Exception {
        start(api.jwksUrl(), SomeOpen.class);
        assertThat(get("/public/hello", null).body()).isEqualTo("hello");
        assertThat(get("/me", null).statusCode()).isEqualTo(401);
        assertThat(get("/me", "Bearer " + MINE.token()).statusCode()).isEqualTo(200);
    }

    @Test
    void isntA401WhenTheKeysCantBeLoaded() throws Exception {
        api.breakDown();
        start(api.jwksUrl());
        assertThat(get("/me", "Bearer " + MINE.token()).statusCode()).isEqualTo(500);
    }

    @Test
    void startsWithoutTheSettingAndKeepsEverythingClosed() throws Exception {
        start(null);
        assertThat(get("/me", null).statusCode()).isEqualTo(401);
        assertThat(get("/me", "Bearer " + MINE.token()).statusCode()).isEqualTo(500);
    }

    static class OwnClient {
        static final SentinelAuth MINE = SentinelAuth.builder().build();

        @Bean
        SentinelAuth mine() {
            return MINE;
        }
    }

    @Test
    void leavesTheAppsOwnClientAlone() {
        start(api.jwksUrl(), OwnClient.class);
        assertThat(app.getBean(SentinelAuth.class)).isSameAs(OwnClient.MINE);
    }
}
