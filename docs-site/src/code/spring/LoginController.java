package com.example.demo;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import org.sentinelauth.SentinelAuth;
import org.sentinelauth.SignIn;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
class LoginController {

    record Form(String email, String password) { }

    private final SentinelAuth sentinel = SentinelAuth.create(); // reads SENTINEL_SECRET_KEY
    private final YourUsers users;

    LoginController(YourUsers users) {
        this.users = users;
    }

    @PostMapping("/login")
    ResponseEntity<?> login(
        @RequestBody Form form,
        @CookieValue(name = "device_id", defaultValue = "") String deviceId,
        HttpServletRequest request) {
        YourUser user = users.find(form.email());
        if (user == null || !users.passwordIsRight(user, form.password())) {
            if (user != null) {
                sentinel.risk().reportFailure(user.id());
            }
            return ResponseEntity.status(401).body(Map.of("error", "Wrong email or password"));
        }

        // The same browser keeps the same ID. Replace anything you didn't make.
        if (!deviceId.matches("[0-9a-f-]{36}")) {
            deviceId = UUID.randomUUID().toString();
        }
        ResponseCookie cookie = ResponseCookie.from("device_id", deviceId)
            .httpOnly(true).secure(true).sameSite("Lax").path("/").maxAge(Duration.ofDays(400))
            .build();

        sentinel.risk().check(new SignIn(user.id(), deviceId, request.getRemoteAddr())
            .withUserAgent(request.getHeader("User-Agent"))
            .withCompleted(true));

        users.startSession(request, user);
        return ResponseEntity.ok().header(HttpHeaders.SET_COOKIE, cookie.toString()).body(Map.of("ok", true));
    }
}
