namespace SentinelAuth;

/// <summary>
/// The settings. <c>AddSentinelAuth()</c> reads them from your configuration, which
/// includes environment variables.
/// </summary>
public sealed class SentinelAuthOptions
{
    /// <summary><c>sk_…</c>, for users and the risk check. From SENTINEL_SECRET_KEY.</summary>
    public string? SecretKey { get; set; }

    /// <summary>For access tokens, from the dashboard. From SENTINEL_JWKS_URL.</summary>
    public string? JwksUrl { get; set; }

    /// <summary>
    /// <c>whsec_…</c>. Two while you replace one by another. From SENTINEL_WEBHOOK_SECRET.
    /// </summary>
    public IReadOnlyList<string> WebhookSecrets { get; set; } = [];

    /// <summary>For your own SentinelAuth server. From SENTINEL_API_URL.</summary>
    public string ApiUrl { get; set; } = "https://api.sentinelauth.org";

    /// <summary>How long to wait for an answer about users.</summary>
    public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(10);

    /// <summary>Hears of failed risk checks. Without it, they go to the log.</summary>
    public Action<Exception>? OnRiskError { get; set; }

    /// <summary>Your own, for proxies. You dispose it.</summary>
    public HttpClient? HttpClient { get; set; }
}
