package com.example.demo;

import org.sentinelauth.SentinelAuth;
import org.sentinelauth.WebhookEvent;
import org.sentinelauth.WebhookSignatureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
class WebhookController {

    private final SentinelAuth sentinel;
    private final YourDatabase database;

    WebhookController(SentinelAuth sentinel, YourDatabase database) {
        this.sentinel = sentinel;
        this.database = database;
    }

    @PostMapping("/webhooks/sentinel")
    ResponseEntity<Void> receive(@RequestBody byte[] body, @RequestHeader HttpHeaders headers) {
        WebhookEvent event;
        try {
            event = sentinel.webhooks().verify(body, headers::getFirst);
        } catch (WebhookSignatureException error) {
            return ResponseEntity.badRequest().build();
        }

        // The same event can come twice. Do nothing the second time.
        boolean isNew = database.saveEventId(event.id());
        if (isNew && event.type().equals("user.created")) {
            database.createProfile((String) event.data().get("userId"), (String) event.data().get("email"));
        }
        return ResponseEntity.noContent().build();
    }
}
