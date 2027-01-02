package org.sentinelauth;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.sentinelauth.Api.Call;

/** Your app's users. */
public final class Users {

    private static final Pattern ID = Pattern.compile(
        "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", Pattern.CASE_INSENSITIVE);

    private final Api api;

    Users(Api api) {
        this.api = api;
    }

    /** The newest 20 users. */
    public UserPage list() {
        return page("/api/users");
    }

    /**
     * One page, newest first.
     *
     * @param limit how many per page, 100 at most
     * @param cursor {@link UserPage#nextCursor()} of the page before; null for the first
     */
    public UserPage list(int limit, String cursor) {
        return page("/api/users?limit=" + limit + (cursor == null ? "" : "&cursor=" + encoded(cursor)));
    }

    /** All users, newest first, page by page as you go. */
    public Stream<User> all() {
        return Stream
            .iterate(list(100, null), Objects::nonNull,
                page -> page.nextCursor() == null ? null : list(100, page.nextCursor()))
            .flatMap(page -> page.users().stream());
    }

    /** The user with exactly this address. */
    public Optional<User> findByEmail(String email) {
        return page("/api/users?email=" + encoded(email) + "&limit=1").users().stream().findFirst();
    }

    public User get(String userId) {
        return User.from(api.send(Call.of("GET", path(userId))));
    }

    /** Deletes the user and their personal data for good. */
    public void delete(String userId) {
        api.send(Call.of("DELETE", path(userId)));
    }

    /**
     * Ends their sessions and keeps them out. Access tokens that you check yourself stay
     * valid until they expire, 15 minutes at most.
     */
    public User block(String userId) {
        return User.from(api.send(Call.of("POST", path(userId) + "/block")));
    }

    public User unblock(String userId) {
        return User.from(api.send(Call.of("POST", path(userId) + "/unblock")));
    }

    /** Where the user is signed in. */
    public List<UserSession> listSessions(String userId) {
        Map<String, Object> answer = api.send(Call.of("GET", path(userId) + "/sessions"));
        return Json.objects(answer, "sessions").stream().map(UserSession::from).toList();
    }

    public void endSession(String userId, String sessionId) {
        api.send(Call.of("DELETE", path(userId) + "/sessions/" + known("Session", sessionId)));
    }

    /** Signs the user out everywhere. Returns how many sessions ended. */
    public int endAllSessions(String userId) {
        Double ended = Json.number(api.send(Call.of("DELETE", path(userId) + "/sessions")), "ended");
        return ended == null ? 0 : ended.intValue();
    }

    private UserPage page(String path) {
        Map<String, Object> answer = api.send(Call.of("GET", path));
        return new UserPage(
            Json.objects(answer, "users").stream().map(User::from).toList(), Json.text(answer, "nextCursor"));
    }

    private static String path(String userId) {
        return "/api/users/" + known("User", userId);
    }

    /** What isn't an ID belongs to nobody, and must not get into an address. */
    private static String known(String what, String id) {
        if (id == null || !ID.matcher(id).matches()) {
            throw new SentinelAuthException(what + " not found", 404, "NOT_FOUND", null, null);
        }
        return id;
    }

    static String encoded(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
