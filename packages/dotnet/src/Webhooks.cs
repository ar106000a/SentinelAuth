using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;

namespace SentinelAuth;

/// <param name="Id">The same when an event comes twice.</param>
/// <param name="Type">Such as user.created. Ignore types you don't know: there may be new ones.</param>
/// <param name="Timestamp">When it happened.</param>
/// <param name="Data">Named as in the docs: <c>Data.GetProperty("userId").GetString()</c>.</param>
public sealed record WebhookEvent(string Id, string Type, DateTimeOffset? Timestamp, JsonElement Data);

public sealed class Webhooks
{
    /// <summary>An older one may be somebody sending it a second time.</summary>
    private const double MaxAgeSeconds = 5 * 60;

    private readonly IReadOnlyList<string> _secrets;
    private readonly TimeProvider _time;

    internal Webhooks(IReadOnlyList<string> secrets, TimeProvider time) => (_secrets, _time) = (secrets, time);

    /// <summary>
    /// Reads the request and returns the event, or throws a
    /// <see cref="WebhookSignatureException"/> if it isn't from SentinelAuth. Nothing may
    /// have read the body before.
    /// </summary>
    public async Task<WebhookEvent> VerifyAsync(HttpRequest request, CancellationToken cancel = default)
    {
        using var body = new MemoryStream();
        await request.Body.CopyToAsync(body, cancel).ConfigureAwait(false);
        return Verify(body.ToArray(), request.Headers);
    }

    /// <summary>The same for a body you read yourself: as it came in, before any parsing.</summary>
    public WebhookEvent Verify(byte[] rawBody, IHeaderDictionary headers)
    {
        var keys = Keys();
        var id = headers["webhook-id"].ToString();
        var timestamp = headers["webhook-timestamp"].ToString();
        var signatures = headers["webhook-signature"].ToString();
        if (id.Length == 0 || timestamp.Length == 0 || signatures.Length == 0)
        {
            throw new WebhookSignatureException("The webhook headers are missing.");
        }
        var isNumber = double.TryParse(timestamp, NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds);
        var age = Math.Abs(_time.GetUtcNow().ToUnixTimeMilliseconds() / 1000.0 - seconds);
        if (!isNumber || !(age <= MaxAgeSeconds)) throw new WebhookSignatureException("The webhook is too old.");

        byte[] signed = [.. Encoding.UTF8.GetBytes($"{id}.{timestamp}."), .. rawBody];
        var expected = keys
            .Select(key => Encoding.UTF8.GetBytes("v1," + Convert.ToBase64String(HMACSHA256.HashData(key, signed))))
            .ToList();
        var valid = signatures.Split(' ')
            .Select(Encoding.UTF8.GetBytes)
            .Any(given => expected.Any(right => CryptographicOperations.FixedTimeEquals(given, right)));
        if (!valid) throw new WebhookSignatureException("The signature is wrong.");

        var json = JsonSerializer.Deserialize<JsonElement>(rawBody);
        return new WebhookEvent(
            id,
            json.TryGetProperty("type", out var type) ? type.GetString() ?? "" : "",
            json.TryGetProperty("timestamp", out var when) ? when.GetDateTimeOffset() : null,
            json.TryGetProperty("data", out var data) ? data : default);
    }

    private List<byte[]> Keys()
    {
        var keys = _secrets.Select(secret => Key(secret.Trim())).ToList();
        return keys.Count > 0 && keys.TrueForAll(key => key.Length > 0)
            ? keys
            : throw new SentinelAuthConfigException(
                "SentinelAuth: SENTINEL_WEBHOOK_SECRET is missing or doesn't start with whsec_. You got it when "
                + "you added the webhook. You can also set WebhookSecrets.");
    }

    private static byte[] Key(string secret)
    {
        const string prefix = "whsec_";
        if (!secret.StartsWith(prefix, StringComparison.Ordinal)) return [];
        var text = secret[prefix.Length..];
        try
        {
            return Convert.FromBase64String(text.PadRight((text.Length + 3) / 4 * 4, '='));
        }
        catch (FormatException)
        {
            return [];
        }
    }
}
