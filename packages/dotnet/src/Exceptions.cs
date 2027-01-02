namespace SentinelAuth;

/// <summary>A setting is missing or can't be right. The message says what to change.</summary>
public sealed class SentinelAuthConfigException(string message) : Exception(message);

/// <summary>The API refused, or couldn't be reached.</summary>
public sealed class SentinelAuthException(
    string message, int status, string code, TimeSpan? retryAfter = null, Exception? inner = null)
    : Exception(message, inner)
{
    /// <summary>The HTTP status; 0 when there was no answer.</summary>
    public int Status { get; } = status;

    /// <summary>For your code, such as NOT_FOUND. Messages may change, codes don't.</summary>
    public string Code { get; } = code;

    /// <summary>How long to wait, with RATE_LIMITED.</summary>
    public TimeSpan? RetryAfter { get; } = retryAfter;
}

/// <summary>Not a webhook of ours, or an old one: answer with status 400.</summary>
public sealed class WebhookSignatureException(string message) : Exception(message);
