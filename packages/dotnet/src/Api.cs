using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SentinelAuth;

internal sealed record Call(HttpMethod Method, string Path, object? Body = null)
{
    public string? IdempotencyKey { get; init; }

    /// <summary>Doing it twice is the same as doing it once.</summary>
    public bool Repeatable { get; init; }

    public TimeSpan? Timeout { get; init; }
}

/// <summary>Sends requests to the API and reads its answers.</summary>
internal sealed class Api(HttpClient http, SentinelAuthOptions options)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower) },
    };

    private static readonly ProductInfoHeaderValue UserAgent = new(
        "sentinelauth-dotnet", typeof(Api).Assembly.GetName().Version!.ToString(3));

    private readonly string _apiUrl = options.ApiUrl.Trim().TrimEnd('/');
    private readonly string _secretKey = options.SecretKey?.Trim() ?? "";
    private readonly TimeSpan _timeout = options.Timeout;

    public async Task<T> SendAsync<T>(Call call, CancellationToken cancel) =>
        await AskAsync<T>(call, cancel).ConfigureAwait(false)
        ?? throw Unexpected((int)HttpStatusCode.NoContent);

    public Task SendAsync(Call call, CancellationToken cancel) => AskAsync<JsonElement>(call, cancel);

    private async Task<T?> AskAsync<T>(Call call, CancellationToken cancel)
    {
        CheckKey();
        try
        {
            try
            {
                return await OnceAsync<T>(call, cancel).ConfigureAwait(false);
            }
            // Not after a timeout: whoever waits has waited long enough.
            catch (Exception error) when (call.Repeatable && error is HttpRequestException or IOException)
            {
                return await OnceAsync<T>(call, cancel).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException error) when (!cancel.IsCancellationRequested)
        {
            throw NoConnection("SentinelAuth didn't answer in time.", error);
        }
        catch (Exception error) when (error is HttpRequestException or IOException)
        {
            throw NoConnection("SentinelAuth couldn't be reached.", error);
        }
    }

    private async Task<T?> OnceAsync<T>(Call call, CancellationToken cancel)
    {
        using var request = new HttpRequestMessage(call.Method, _apiUrl + call.Path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _secretKey);
        request.Headers.UserAgent.Add(UserAgent);
        if (call.IdempotencyKey is not null) request.Headers.Add("Idempotency-Key", call.IdempotencyKey);
        if (call.Body is not null)
        {
            request.Content = new StringContent(
                JsonSerializer.Serialize(call.Body, Json), Encoding.UTF8, "application/json");
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        timeout.CancelAfter(call.Timeout ?? _timeout);
        using var answer = await http.SendAsync(request, timeout.Token).ConfigureAwait(false);
        if (answer.StatusCode == HttpStatusCode.NoContent) return default;
        var text = await answer.Content.ReadAsStringAsync(timeout.Token).ConfigureAwait(false);
        return Read<T>(answer, text);
    }

    private static T Read<T>(HttpResponseMessage answer, string text)
    {
        var status = (int)answer.StatusCode;
        JsonElement error = default;
        try
        {
            var body = JsonSerializer.Deserialize<JsonElement>(text, Json);
            if (body.ValueKind == JsonValueKind.Object)
            {
                if (answer.IsSuccessStatusCode
                    && body.TryGetProperty("data", out var data)
                    && data.ValueKind == JsonValueKind.Object)
                {
                    return data.Deserialize<T>(Json)!;
                }
                body.TryGetProperty("error", out error);
            }
        }
        catch (JsonException inner)
        {
            throw Unexpected(status, inner);
        }
        if (error.ValueKind != JsonValueKind.Object) throw Unexpected(status);
        throw new SentinelAuthException(
            Text(error, "message") ?? Unexpected(status).Message,
            status,
            Text(error, "code") ?? "UNEXPECTED_ANSWER",
            answer.Headers.RetryAfter?.Delta);
    }

    private static string? Text(JsonElement error, string name) =>
        error.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    // Checked at the first call: an app that only checks tokens needs no key.
    private void CheckKey()
    {
        if (_secretKey.Length == 0)
        {
            throw new SentinelAuthConfigException(
                "SentinelAuth: the secret key is missing. Set SENTINEL_SECRET_KEY on your server, or set SecretKey.");
        }
        if (_secretKey.StartsWith("pk_", StringComparison.Ordinal))
        {
            throw new SentinelAuthConfigException(
                "SentinelAuth: this is the publishable key (pk_…). Your server needs the secret key (sk_…).");
        }
    }

    private static SentinelAuthException Unexpected(int status, Exception? inner = null) =>
        new($"SentinelAuth answered with status {status}.", status, "UNEXPECTED_ANSWER", null, inner);

    private static SentinelAuthException NoConnection(string message, Exception inner) =>
        new(message, 0, "NO_CONNECTION", null, inner);
}
