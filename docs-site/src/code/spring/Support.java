package com.example.demo;

import org.sentinelauth.SentinelAuth;
import org.springframework.stereotype.Service;

@Service
class Support {

    private final SentinelAuth sentinel;

    Support(SentinelAuth sentinel) {
        this.sentinel = sentinel;
    }

    void lockOut(String email) {
        sentinel.users().findByEmail(email).ifPresent(user -> {
            // Where they are signed in
            sentinel.users().listSessions(user.id())
                .forEach(session -> System.out.println(session.device()));

            sentinel.users().endAllSessions(user.id()); // signs them out everywhere
            sentinel.users().block(user.id()); // and keeps them out
        });
    }

    void printAll() {
        // Every user, newest first, page by page as you go
        sentinel.users().all().forEach(user ->
            System.out.println(user.id() + " " + user.email() + " " + user.lastLoginAt()));
    }
}
