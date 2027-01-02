namespace SentinelAuth;

/// <param name="UserId">Your own ID for the user. No email address.</param>
/// <param name="DeviceId">A random ID that your server keeps in an HttpOnly cookie.</param>
/// <param name="Ip">The visitor's address, not your proxy's.</param>
public sealed record SignIn(string UserId, string DeviceId, string Ip)
{
    public string? UserAgent { get; init; }

    /// <summary>True when this sign-in goes through whatever we answer.</summary>
    public bool? Completed { get; init; }
}

/// <param name="Id">For ReportOutcomeAsync(). Null when this month's checks are used up.</param>
/// <param name="Score">0 to 1, higher is riskier. It isn't a probability.</param>
/// <param name="Status">scored, or why there is no score: no_history, engine_unavailable, limit_reached.</param>
/// <param name="Signals">What was unusual, such as new_device. Don't show it to the person signing in.</param>
/// <param name="History">How well we know the user: none, short or enough.</param>
/// <param name="Missing">What we couldn't look at, such as location.</param>
public sealed record RiskCheck(
    string? Id,
    double? Score,
    string Status,
    IReadOnlyList<string> Signals,
    string History,
    IReadOnlyList<string> Missing,
    string? ModelVersion);

/// <summary>How a sign-in ended.</summary>
public enum RiskOutcome
{
    /// <summary>They got in and you didn't ask for anything.</summary>
    Completed,

    /// <summary>They passed your code, or said that it was them.</summary>
    ChallengePassed,

    /// <summary>They didn't pass it.</summary>
    ChallengeFailed,

    /// <summary>It wasn't the user.</summary>
    AccountTakeover,
}

/// <summary>
/// For apps with a login of their own. Checks and reports never throw: when something
/// fails, <see cref="SentinelAuthOptions.OnRiskError"/> hears of it and your sign-in goes on.
/// </summary>
public sealed class Risk
{
    /// <summary>People are waiting to get in.</summary>
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(2);

    private readonly Api _api;
    private readonly Action<Exception> _onError;

    internal Risk(Api api, Action<Exception> onError) => (_api, _onError) = (api, onError);

    /// <summary>After the password check. Null when there is no answer.</summary>
    public async Task<RiskCheck?> CheckAsync(
        SignIn signIn, string? idempotencyKey = null, CancellationToken cancel = default)
    {
        RiskCheck? check = null;
        await QuietlyAsync(async () => check = await _api.SendAsync<RiskCheck>(
            new Call(HttpMethod.Post, "/api/risk/checks", signIn)
            {
                IdempotencyKey = idempotencyKey ?? Guid.NewGuid().ToString(),
                Repeatable = true,
                Timeout = Timeout,
            }, cancel).ConfigureAwait(false), cancel).ConfigureAwait(false);
        return check;
    }

    /// <summary>How a sign-in ended. Takes <c>check?.Id</c>, so it needs no <c>if</c>.</summary>
    public Task ReportOutcomeAsync(string? checkId, RiskOutcome outcome, CancellationToken cancel = default) =>
        string.IsNullOrEmpty(checkId)
            ? Task.CompletedTask
            : ReportAsync($"/api/risk/checks/{Uri.EscapeDataString(checkId)}/outcome", new { outcome }, cancel);

    /// <summary>A wrong password.</summary>
    public Task ReportFailureAsync(string userId, CancellationToken cancel = default) =>
        ReportAsync("/api/risk/failures", new { userId }, cancel);

    /// <summary>Forgets a user you deleted. This one throws, so that you can try again.</summary>
    public Task DeleteUserAsync(string userId, CancellationToken cancel = default) =>
        _api.SendAsync(new Call(HttpMethod.Post, "/api/risk/users/delete", new { userId }), cancel);

    private Task ReportAsync(string path, object body, CancellationToken cancel) => QuietlyAsync(
        () => _api.SendAsync(new Call(HttpMethod.Post, path, body) { Timeout = Timeout }, cancel), cancel);

    private async Task QuietlyAsync(Func<Task> send, CancellationToken cancel)
    {
        try
        {
            await send().ConfigureAwait(false);
        }
        catch (Exception error) when (!cancel.IsCancellationRequested)
        {
            _onError(error);
        }
    }
}
