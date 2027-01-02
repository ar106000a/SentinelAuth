# SentinelAuth for Java

SentinelAuth for your own backend in Java: check who is calling, manage your users,
score sign-ins and verify webhooks.

| Package                                             | For                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `org.sentinelauth:sentinelauth-spring-boot-starter` | Spring Boot 4 with Spring MVC: our access tokens in Spring Security, and the client as a bean |
| `org.sentinelauth:sentinelauth`                     | Everything else. Java 17 or later.                                                            |

```xml
<dependency>
  <groupId>org.sentinelauth</groupId>
  <artifactId>sentinelauth-spring-boot-starter</artifactId>
  <version>0.1.0</version>
</dependency>
```

## Settings

Environment variables, or `application.properties` with Spring Boot:

```properties
SENTINEL_JWKS_URL=https://api.sentinelauth.org/tenants/your-tenant-id/.well-known/jwks.json
SENTINEL_SECRET_KEY=sk_your_key
SENTINEL_WEBHOOK_SECRET=whsec_your_secret
```

They are in your SentinelAuth dashboard. You need only those you use: the JWKS URL
for tokens, the secret key for users and risk checks, the webhook secret for
webhooks. The secret key can read and delete all your users: keep it on the server.

## Who is calling

With the starter, every route needs a valid access token:

```java
@GetMapping("/me")
Map<String, String> me(@AuthenticationPrincipal Jwt user) {
    return Map.of("id", user.getSubject(), "email", user.getClaimAsString("email"));
}
```

Without it, `sentinel.authenticate(authorizationHeader)` gives the session, or an
empty `Optional`. Tokens are checked on your server with your app's public keys,
without a request to us each time. A blocked user's token stays valid until it
expires, 15 minutes at most.

## Users, risk checks, webhooks

```java
SentinelAuth sentinel = SentinelAuth.create(); // or the starter's bean

sentinel.users().findByEmail("ada@example.com")
    .ifPresent(ada -> sentinel.users().block(ada.id()));
sentinel.users().all().forEach(user -> System.out.println(user.email()));

// For apps that keep their own login. Never throws; empty when we can't be reached.
Optional<RiskCheck> risk = sentinel.risk().check(new SignIn(userId, deviceId, ip));

// With the raw body, before any JSON parsing. Throws if it isn't ours.
WebhookEvent event = sentinel.webhooks().verify(rawBody, request::getHeader);
```

## More

- [These packages](https://docs.sentinelauth.org/backend/spring-boot/)
- [Manage users](https://docs.sentinelauth.org/backend/users/)
- [Risk check](https://docs.sentinelauth.org/guides/risk-check/)
- [Webhooks](https://docs.sentinelauth.org/guides/webhooks/)
- [Every endpoint](https://docs.sentinelauth.org/api/)

## License

MIT
