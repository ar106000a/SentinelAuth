using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;

namespace SentinelAuth;

/// <param name="Id"><c>sub</c> in access tokens, <c>userId</c> in webhooks.</param>
/// <param name="IsVerified">They confirmed their email address.</param>
/// <param name="MfaEnabled">They turned two-factor on.</param>
/// <param name="Blocked">Your team keeps them out.</param>
/// <param name="Frozen">They reported a change that wasn't theirs.</param>
/// <param name="LastLoginAt">Null if they never signed in.</param>
public sealed record User(
    string Id,
    string Email,
    bool IsVerified,
    bool MfaEnabled,
    bool Blocked,
    bool Frozen,
    DateTimeOffset? LastLoginAt,
    DateTimeOffset CreatedAt);

/// <param name="Device">For people to recognise it by, such as "Chrome on macOS".</param>
public sealed record UserSession(
    string Id, string Device, string? IpAddress, DateTimeOffset CreatedAt, DateTimeOffset? LastUsedAt);

/// <param name="NextCursor">For the next page; null on the last.</param>
public sealed record UserPage(IReadOnlyList<User> Users, string? NextCursor);

/// <summary>Your app's users. Needs the secret key.</summary>
public sealed partial class Users
{
    private sealed record Sessions(IReadOnlyList<UserSession> List)
    {
        [System.Text.Json.Serialization.JsonPropertyName("sessions")]
        public IReadOnlyList<UserSession> List { get; init; } = List;
    }

    private sealed record Ended(int Count)
    {
        [System.Text.Json.Serialization.JsonPropertyName("ended")]
        public int Count { get; init; } = Count;
    }

    private readonly Api _api;

    internal Users(Api api) => _api = api;

    /// <summary>One page, newest first: 20 users, or up to 100 with <paramref name="limit"/>.</summary>
    public Task<UserPage> ListAsync(
        string? email = null, int? limit = null, string? cursor = null, CancellationToken cancel = default)
    {
        var query = new (string Name, string? Value)[]
        {
            ("email", email), ("limit", limit?.ToString(System.Globalization.CultureInfo.InvariantCulture)), ("cursor", cursor),
        };
        var text = string.Join('&', query
            .Where(one => one.Value is not null)
            .Select(one => $"{one.Name}={Uri.EscapeDataString(one.Value!)}"));
        return _api.SendAsync<UserPage>(
            new Call(HttpMethod.Get, text.Length > 0 ? $"/api/users?{text}" : "/api/users") { Repeatable = true }, cancel);
    }

    /// <summary>All users, newest first, page by page as you go.</summary>
    public async IAsyncEnumerable<User> AllAsync([EnumeratorCancellation] CancellationToken cancel = default)
    {
        string? cursor = null;
        do
        {
            var page = await ListAsync(limit: 100, cursor: cursor, cancel: cancel).ConfigureAwait(false);
            foreach (var user in page.Users) yield return user;
            cursor = page.NextCursor;
        }
        while (cursor is not null);
    }

    public async Task<User?> FindByEmailAsync(string email, CancellationToken cancel = default) =>
        (await ListAsync(email, limit: 1, cancel: cancel).ConfigureAwait(false)).Users.FirstOrDefault();

    public Task<User> GetAsync(string userId, CancellationToken cancel = default) =>
        AskAsync<User>(HttpMethod.Get, userId, "", cancel);

    /// <summary>Deletes the user and their personal data for good.</summary>
    public async Task DeleteAsync(string userId, CancellationToken cancel = default) =>
        await _api.SendAsync(new Call(HttpMethod.Delete, Path(userId)), cancel).ConfigureAwait(false);

    /// <summary>
    /// Ends their sessions and keeps them out. Access tokens that you check yourself stay
    /// valid until they expire, 15 minutes at most.
    /// </summary>
    public Task<User> BlockAsync(string userId, CancellationToken cancel = default) =>
        AskAsync<User>(HttpMethod.Post, userId, "/block", cancel);

    public Task<User> UnblockAsync(string userId, CancellationToken cancel = default) =>
        AskAsync<User>(HttpMethod.Post, userId, "/unblock", cancel);

    /// <summary>Where the user is signed in.</summary>
    public async Task<IReadOnlyList<UserSession>> ListSessionsAsync(
        string userId, CancellationToken cancel = default) =>
        (await AskAsync<Sessions>(HttpMethod.Get, userId, "/sessions", cancel).ConfigureAwait(false)).List;

    public async Task EndSessionAsync(string userId, string sessionId, CancellationToken cancel = default) =>
        await _api.SendAsync(
            new Call(HttpMethod.Delete, $"{Path(userId)}/sessions/{Known("Session", sessionId)}"), cancel)
            .ConfigureAwait(false);

    /// <summary>Signs the user out everywhere. Returns how many sessions ended.</summary>
    public async Task<int> EndAllSessionsAsync(string userId, CancellationToken cancel = default) =>
        (await AskAsync<Ended>(HttpMethod.Delete, userId, "/sessions", cancel).ConfigureAwait(false)).Count;

    // Async, so that a wrong ID is thrown when it is awaited, as everything else.
    private async Task<T> AskAsync<T>(HttpMethod method, string userId, string action, CancellationToken cancel) =>
        await _api.SendAsync<T>(
            new Call(method, Path(userId) + action) { Repeatable = method == HttpMethod.Get }, cancel)
            .ConfigureAwait(false);

    private static string Path(string userId) => $"/api/users/{Known("User", userId)}";

    /// <summary>What isn't an ID belongs to nobody, and must not get into an address.</summary>
    private static string Known(string what, string id) => Uuid().IsMatch(id)
        ? id
        : throw new SentinelAuthException($"{what} not found", 404, "NOT_FOUND");

    [GeneratedRegex(
        @"\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Uuid();
}
