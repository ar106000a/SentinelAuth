using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace SentinelAuth;

/// <summary>
/// Checks tokens with the app's public keys. The key set belongs to one app, so other
/// apps' tokens don't pass.
/// </summary>
internal sealed class TokenReader(string? jwksUrl, HttpClient http, TimeProvider time)
{
    /// <summary>How long keys count. After that, a key you rolled is refused.</summary>
    private static readonly TimeSpan MaxAge = TimeSpan.FromMinutes(10);

    /// <summary>Between two loads for a key ID we don't know: anyone can invent those.</summary>
    private static readonly TimeSpan Cooldown = TimeSpan.FromSeconds(30);

    private static readonly TimeSpan LoadTimeout = TimeSpan.FromSeconds(5);

    private static readonly JsonWebTokenHandler Handler = new();

    private sealed record KeySet(Dictionary<string, JsonWebKey> Keys, long LoadedAt);

    private readonly SemaphoreSlim _lock = new(1, 1);
    private volatile KeySet? _keys;
    private volatile int _failures;

    public async Task<Session?> ReadAsync(string token, CancellationToken cancel)
    {
        var url = Url();
        if (KeyId(token) is not { } kid) return null;
        if (MustLoad(kid))
        {
            var failures = _failures;
            await _lock.WaitAsync(cancel).ConfigureAwait(false);
            try
            {
                if (_failures != failures) throw NoKeys(); // it failed while we waited
                // Not with the caller's token: others wait for these keys too.
                if (MustLoad(kid)) _keys = await LoadAsync(url).ConfigureAwait(false);
            }
            finally
            {
                _lock.Release();
            }
        }
        if (!_keys!.Keys.TryGetValue(kid, out var key)) return null;

        var result = await Handler.ValidateTokenAsync(token, new TokenValidationParameters
        {
            IssuerSigningKey = key,
            ValidAlgorithms = [SecurityAlgorithms.RsaSha256],
            ValidIssuer = "sentinelauth",
            ValidateAudience = false, // the keys belong to your app alone
            ClockSkew = TimeSpan.FromSeconds(5),
        }).ConfigureAwait(false);
        if (!result.IsValid) return null;
        var jwt = (JsonWebToken)result.SecurityToken;
        if (string.IsNullOrEmpty(jwt.Subject)) return null;
        return new Session(
            new SessionUser(jwt.Subject, Claim<string>(jwt, "email") ?? "", Claim<bool>(jwt, "isVerified")),
            Claim<string>(jwt, "sessionId") ?? "",
            token,
            new DateTimeOffset(jwt.ValidTo, TimeSpan.Zero));
    }

    private bool MustLoad(string kid) => _keys is not { } keys
        || time.GetElapsedTime(keys.LoadedAt) > (keys.Keys.ContainsKey(kid) ? MaxAge : Cooldown);

    private async Task<KeySet> LoadAsync(Uri url)
    {
        try
        {
            using var timeout = new CancellationTokenSource(LoadTimeout);
            var json = await http.GetStringAsync(url, timeout.Token).ConfigureAwait(false);
            var keys = new JsonWebKeySet(json).Keys
                .Where(key => key.Kty == "RSA" && !string.IsNullOrEmpty(key.Kid))
                .DistinctBy(key => key.Kid)
                .ToDictionary(key => key.Kid);
            return new KeySet(keys, time.GetTimestamp());
        }
        catch (Exception error)
        {
            _failures++;
            throw NoKeys(error);
        }
    }

    private Uri Url() =>
        Uri.TryCreate(jwksUrl?.Trim(), UriKind.Absolute, out var url) && url.Scheme is "https" or "http"
            ? url
            : throw new SentinelAuthConfigException(
                "SentinelAuth: SENTINEL_JWKS_URL is missing or not an address. Copy it from API keys in "
                + "the dashboard, or set JwksUrl.");

    private static SentinelAuthException NoKeys(Exception? inner = null) => new(
        "SentinelAuth: couldn't load the keys that access tokens are checked with.", 0, "NO_KEYS", null, inner);

    /// <summary>Which key the token names, if it looks like one of our tokens.</summary>
    private static string? KeyId(string token)
    {
        try
        {
            var jwt = new JsonWebToken(token);
            return jwt.Alg == SecurityAlgorithms.RsaSha256 && !string.IsNullOrEmpty(jwt.Kid) ? jwt.Kid : null;
        }
        catch (Exception error) when (error is ArgumentException or SecurityTokenException)
        {
            return null;
        }
    }

    private static T? Claim<T>(JsonWebToken jwt, string name) =>
        jwt.TryGetPayloadValue<T>(name, out var value) ? value : default;
}
