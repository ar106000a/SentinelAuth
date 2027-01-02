using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace SentinelAuth;

/// <summary>Make one when your server starts and share it. It keeps the keys it loaded.</summary>
public sealed partial class SentinelAuthClient : IDisposable
{
    private readonly HttpClient? _own;
    private readonly TokenReader _tokens;

    public SentinelAuthClient(
        SentinelAuthOptions options, ILogger<SentinelAuthClient>? logger = null, TimeProvider? time = null)
    {
        logger ??= NullLogger<SentinelAuthClient>.Instance;
        time ??= TimeProvider.System;
        var http = options.HttpClient ?? (_own = new HttpClient(new SocketsHttpHandler
        {
            // So that it notices when our address changes.
            PooledConnectionLifetime = TimeSpan.FromMinutes(5),
            AllowAutoRedirect = false,
        })
        { Timeout = Timeout.InfiniteTimeSpan });
        var api = new Api(http, options);
        _tokens = new TokenReader(options.JwksUrl, http, time);
        Users = new Users(api);
        Risk = new Risk(api, options.OnRiskError
            ?? (error => logger.LogError(error, "SentinelAuth risk check failed")));
        Webhooks = new Webhooks(options.WebhookSecrets, time);
    }

    public Users Users { get; }

    public Risk Risk { get; }

    public Webhooks Webhooks { get; }

    /// <summary>Null for a token that is expired, changed or not from this app.</summary>
    public Task<Session?> VerifyTokenAsync(string token, CancellationToken cancel = default) =>
        _tokens.ReadAsync(token, cancel);

    /// <summary>
    /// Who sent this request, by its <c>Authorization: Bearer …</c> header, or null. In
    /// ASP.NET Core, <c>RequireAuthorization()</c> does this for you.
    /// </summary>
    public Task<Session?> AuthenticateAsync(string? authorization, CancellationToken cancel = default) =>
        BearerToken().Match(authorization ?? "") is { Success: true } found
            ? VerifyTokenAsync(found.Groups[1].Value, cancel)
            : Task.FromResult<Session?>(null);

    public void Dispose() => _own?.Dispose();

    [GeneratedRegex(@"\ABearer +(\S+)\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BearerToken();
}
