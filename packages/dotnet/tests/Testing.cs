using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace SentinelAuth.Tests;

/// <summary>An app's signing key, and tokens signed with it.</summary>
internal sealed class SigningKey(string kid)
{
    private readonly RSA _rsa = RSA.Create(2048);

    public string Kid { get; set; } = kid;

    public string Modulus => Encode(_rsa.ExportParameters(false).Modulus!);

    public object Jwk => new
    {
        kty = "RSA",
        kid = Kid,
        alg = "RS256",
        use = "sig",
        n = Modulus,
        e = Encode(_rsa.ExportParameters(false).Exponent!),
    };

    /// <summary>An access token as the API makes them.</summary>
    public string Token(
        int secondsLeft = 900, string issuer = "sentinelauth", string? leaveOut = null)
    {
        var claims = new Dictionary<string, object>
        {
            ["sub"] = "u-1",
            ["iss"] = issuer,
            // Our clock may be ahead of yours.
            ["iat"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 60,
            ["exp"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds() + secondsLeft,
            ["tenantId"] = "t-1",
            ["email"] = "ada@example.com",
            ["isVerified"] = true,
            ["sessionId"] = "s-1",
        };
        if (leaveOut is not null) claims.Remove(leaveOut);
        var signed = $"{Part(new { alg = "RS256", kid = Kid })}.{Part(claims)}";
        var signature = _rsa.SignData(
            Encoding.ASCII.GetBytes(signed), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        return $"{signed}.{Encode(signature)}";
    }

    public static string Part(object value) => Encode(JsonSerializer.SerializeToUtf8Bytes(value));

    public static string Encode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

/// <summary>Stands in for our servers and remembers what it was asked.</summary>
internal sealed class FakeApi : HttpMessageHandler
{
    public const string JwksUrl = "https://api.test/jwks.json";

    public List<(string Method, Uri Url, HttpRequestMessage Request, string Body)> Calls { get; } = [];

    /// <summary>What to answer next. Afterwards, <see cref="Usual"/>.</summary>
    public Queue<Func<HttpResponseMessage>> Answers { get; } = new();

    public Func<HttpRequestMessage, HttpResponseMessage> Usual { get; set; } = _ => Ok("{}");

    public TimeSpan Delay { get; set; }

    public static FakeApi WithKeys(params SigningKey[] keys)
    {
        var api = new FakeApi();
        api.Publish(keys);
        return api;
    }

    public void Publish(params object[] keys) =>
        Usual = _ => Json(200, JsonSerializer.Serialize(
            new { keys = keys.Select(key => key is SigningKey mine ? mine.Jwk : key) }));

    public void Break() => Usual = _ => Json(500, "{}");

    public SentinelAuthClient Client(
        Action<SentinelAuthOptions>? configure = null, TimeProvider? time = null)
    {
        var options = new SentinelAuthOptions
        {
            SecretKey = "sk_test",
            JwksUrl = JwksUrl,
            HttpClient = new HttpClient(this),
        };
        configure?.Invoke(options);
        return new SentinelAuthClient(options, time: time);
    }

    public static HttpResponseMessage Json(int status, string body) => new((HttpStatusCode)status)
    {
        Content = new StringContent(body, Encoding.UTF8, "application/json"),
    };

    public static HttpResponseMessage Ok(string data) =>
        Json(200, $$"""{"success":true,"data":{{data}}}""");

    public static HttpResponseMessage Refused(int status, string message, string code) =>
        Json(status, $$$"""{"success":false,"error":{"message":"{{{message}}}","code":"{{{code}}}"}}""");

    protected override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request, CancellationToken cancel)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancel);
        Func<HttpResponseMessage>? answer;
        lock (Calls)
        {
            Calls.Add((request.Method.Method, request.RequestUri!, request, body));
            Answers.TryDequeue(out answer);
        }
        await Task.Delay(Delay, cancel);
        return answer is null ? Usual(request) : answer();
    }
}

internal sealed class FakeTime(DateTimeOffset now) : TimeProvider
{
    private DateTimeOffset _now = now;

    public void Pass(double seconds) => _now = _now.AddSeconds(seconds);

    public override DateTimeOffset GetUtcNow() => _now;

    public override long TimestampFrequency => TimeSpan.TicksPerSecond;

    public override long GetTimestamp() => _now.UtcTicks;
}
