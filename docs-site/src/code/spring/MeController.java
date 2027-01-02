package com.example.demo;

import java.util.Map;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class MeController {

    @GetMapping("/me")
    Map<String, String> me(@AuthenticationPrincipal Jwt user) {
        return Map.of("id", user.getSubject(), "email", user.getClaimAsString("email"));
    }
}
