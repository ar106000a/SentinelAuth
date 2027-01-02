using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging;

namespace SentinelAuth.Tests;

public class ApiTests
{
    private const string Id = "0b9f7c0e-5d0e-4c53-a0c4-8f7f0c2f3f55";
    private const string SessionId = "3f0c1f0e-7a53-4f0e-9d55-0d3c1a1b8c11";
    private const string User = $$"""
        {"id":"{{Id}}","email":"ada@example.com","isVerified":true,"mfaEnabled":false,"blocked":false,
         "frozen":false,"lastLoginAt":null,"createdAt":"2027-01-20T09:00:00.000Z","somethingNew":1}
        """;
    private const string Check = $$"""
        {"id":"{{Id}}","score":0.5,"status":"scored","signals":["new_device"],"history":"short",
         "missing":[],"modelVersion":"3"}
        """;
    private static readonly SignIn SignIn = new("42", "q7Jw2nT0cV5xRk9B", "1.1.1.1");
    private static readonly JsonNode Spec = JsonNode.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "openapi.json")))!;

    private readonly FakeApi _api = new()
    {
        Usual = request => (request.Method.Method, request.RequestUri!.AbsolutePath) switch
        {
            (_, "/api/risk/checks") => FakeApi.Ok(Check),
            (_, "/api/users") => FakeApi.Ok($$"""{"users":[{{User}}],"nextCursor":null}"""),
            ("GET", var path) when path.EndsWith("/sessions") => FakeApi.Ok(
                $$"""{"sessions":[{"id":"{{SessionId}}","device":"Chrome","ipAddress":null,"createdAt":"2027-01-20T09:00:00Z","lastUsedAt":null}]}"""),
            (_, var path) when path.EndsWith("/sessions") => FakeApi.Ok("""{"ended":2}"""),
            (_, var path) when path.StartsWith("/api/risk/") => new HttpResponseMessage(System.Net.HttpStatusCode.NoContent),
            _ => FakeApi.Ok(User),
        },
    };

    private static HttpResponseMessage Lost() => throw new HttpRequestException("lost");

    [Fact]
    public async Task Calls_every_operation_of_the_server_api()
    {
        var sentinel = _api.Client();
        await sentinel.Users.ListAsync();
        await sentinel.Users.GetAsync(Id);
        await sentinel.Users.DeleteAsync(Id);
        await sentinel.Users.BlockAsync(Id);
        await sentinel.Users.UnblockAsync(Id);
        Assert.Equal("Chrome", (await sentinel.Users.ListSessionsAsync(Id)).Single().Device);
        await sentinel.Users.EndSessionAsync(Id, SessionId);
        Assert.Equal(2, await sentinel.Users.EndAllSessionsAsync(Id));
        Assert.NotNull(await sentinel.Risk.CheckAsync(SignIn));
        await sentinel.Risk.ReportOutcomeAsync(Id, RiskOutcome.Completed);
        await sentinel.Risk.ReportFailureAsync("42");
        await sentinel.Risk.DeleteUserAsync("42");

        var called = _api.Calls.Select(call => $"{call.Method} {call.Url.AbsolutePath}"
            .Replace($"sessions/{SessionId}", "sessions/{sessionId}").Replace(Id, "{id}"));
        var described = Spec["paths"]!.AsObject().SelectMany(path =>
            path.Value!.AsObject().Select(method => $"{method.Key.ToUpperInvariant()} {path.Key}"));
        Assert.Equal(described.Order(), called.Order());
    }

    [Theory]
    [InlineData(typeof(User), "User")]
    [InlineData(typeof(UserSession), "Session")]
    [InlineData(typeof(RiskCheck), "RiskCheck")]
    public void Answers_have_the_fields_of_the_api(Type model, string schema)
    {
        var described = Spec["components"]!["schemas"]![schema]!["properties"]!.AsObject().Select(p => p.Key);
        var known = model.GetProperties().Select(p => JsonNamingPolicy.CamelCase.ConvertName(p.Name));
        Assert.Equal(described.Order(), known.Order());
    }

    [Fact]
    public void Knows_every_outcome_of_the_api()
    {
        var body = Spec["paths"]!["/api/risk/checks/{id}/outcome"]!["post"]!["requestBody"]!.ToJsonString();
        var described = Regex.Matches(body, "\"(completed|[a-z]+_[a-z]+)\"").Select(m => m.Groups[1].Value).Distinct();
        var known = Enum.GetNames<RiskOutcome>().Select(JsonNamingPolicy.SnakeCaseLower.ConvertName);
        Assert.Equal(described.Order(), known.Order());
    }

    [Fact]
    public async Task Reads_the_answers()
    {
        var user = await _api.Client().Users.GetAsync(Id);
        Assert.Equal(
            new User(Id, "ada@example.com", true, false, false, false, null, DateTimeOffset.Parse("2027-01-20T09:00Z")),
            user);
        var check = await _api.Client().Risk.CheckAsync(SignIn);
        Assert.Equal((0.5, "new_device", "3"), (check!.Score, check.Signals.Single(), check.ModelVersion));
    }

    [Fact]
    public async Task Sends_the_secret_key_and_the_filters()
    {
        await _api.Client().Users.ListAsync(email: "a+b@example.com", limit: 5);
        var call = Assert.Single(_api.Calls);
        Assert.Equal("?email=a%2Bb%40example.com&limit=5", call.Url.Query);
        Assert.Equal("Bearer sk_test", call.Request.Headers.Authorization!.ToString());
        Assert.Matches(@"^sentinelauth-dotnet/\d+\.\d+\.\d+$", call.Request.Headers.UserAgent.ToString());
    }

    [Fact]
    public async Task Goes_through_all_pages()
    {
        _api.Answers.Enqueue(() => FakeApi.Ok($$"""{"users":[{{User}},{{User}}],"nextCursor":"next"}"""));
        var seen = 0;
        await foreach (var _ in _api.Client().Users.AllAsync()) seen++;
        Assert.Equal(3, seen);
        Assert.Equal("?limit=100", _api.Calls[0].Url.Query);
        Assert.Contains("cursor=next", _api.Calls[1].Url.Query);
    }

    [Fact]
    public async Task Finds_one_by_email_or_null()
    {
        Assert.Equal(Id, (await _api.Client().Users.FindByEmailAsync("ada@example.com"))?.Id);
        _api.Answers.Enqueue(() => FakeApi.Ok("""{"users":[],"nextCursor":null}"""));
        Assert.Null(await _api.Client().Users.FindByEmailAsync("ada@example.com"));
    }

    [Theory]
    [InlineData("")]
    [InlineData(".")]
    [InlineData("..")]
    [InlineData("../risk/failures")]
    [InlineData("a/b")]
    [InlineData("?x")]
    [InlineData(Id + "\n")]
    [InlineData("{" + Id + "}")]
    public async Task Never_sends_an_id_that_could_change_the_address(string bad)
    {
        var users = _api.Client().Users;
        var error = await Assert.ThrowsAsync<SentinelAuthException>(() => users.DeleteAsync(bad));
        Assert.Equal((404, "NOT_FOUND"), (error.Status, error.Code));
        await Assert.ThrowsAsync<SentinelAuthException>(() => users.EndSessionAsync(Id, bad));
        Assert.Empty(_api.Calls);
    }

    [Fact]
    public async Task Throws_what_the_api_says()
    {
        _api.Answers.Enqueue(() =>
        {
            var answer = FakeApi.Refused(429, "Too many", "RATE_LIMITED");
            answer.Headers.Add("Retry-After", "7");
            return answer;
        });
        var error = await Assert.ThrowsAsync<SentinelAuthException>(() => _api.Client().Users.BlockAsync(Id));
        Assert.Equal(
            ("Too many", 429, "RATE_LIMITED", TimeSpan.FromSeconds(7)),
            (error.Message, error.Status, error.Code, error.RetryAfter));
    }

    [Theory]
    [InlineData(502, "<html>")]
    [InlineData(200, "<html>")]
    [InlineData(200, "[]")]
    [InlineData(200, """{"data":[]}""")]
    [InlineData(500, """{"error":"x"}""")]
    public async Task Understands_an_answer_that_isnt_ours(int status, string body)
    {
        _api.Answers.Enqueue(() => FakeApi.Json(status, body));
        var error = await Assert.ThrowsAsync<SentinelAuthException>(() => _api.Client().Users.BlockAsync(Id));
        Assert.Equal((status, "UNEXPECTED_ANSWER"), (error.Status, error.Code));
    }

    [Fact]
    public async Task Reads_again_after_a_lost_connection_but_doesnt_delete_again()
    {
        var users = _api.Client().Users;
        _api.Answers.Enqueue(Lost);
        Assert.Equal(Id, (await users.GetAsync(Id)).Id);
        Assert.Equal(2, _api.Calls.Count);

        _api.Calls.Clear();
        _api.Answers.Enqueue(Lost);
        var error = await Assert.ThrowsAsync<SentinelAuthException>(() => users.DeleteAsync(Id));
        Assert.Equal((0, "NO_CONNECTION"), (error.Status, error.Code));
        Assert.Single(_api.Calls);
    }

    [Fact]
    public async Task Gives_up_on_a_server_that_doesnt_answer()
    {
        _api.Delay = TimeSpan.FromSeconds(30);
        var users = _api.Client(options => options.Timeout = TimeSpan.FromMilliseconds(20)).Users;
        var error = await Assert.ThrowsAsync<SentinelAuthException>(() => users.GetAsync(Id));
        Assert.Equal("NO_CONNECTION", error.Code);
        Assert.Contains("in time", error.Message);
        Assert.Single(_api.Calls);
    }

    [Fact]
    public async Task Stops_when_the_caller_does()
    {
        _api.Delay = TimeSpan.FromSeconds(30);
        using var cancel = new CancellationTokenSource(20);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => _api.Client().Users.GetAsync(Id, cancel.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => _api.Client().Risk.CheckAsync(SignIn, cancel: cancel.Token));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("pk_test")]
    public async Task Asks_for_a_missing_or_wrong_secret_key(string? key)
    {
        var users = _api.Client(options => options.SecretKey = key).Users;
        var error = await Assert.ThrowsAsync<SentinelAuthConfigException>(() => users.GetAsync(Id));
        Assert.Contains("secret key", error.Message);
    }

    [Fact]
    public async Task Takes_settings_with_spaces_and_slashes()
    {
        await _api.Client(options =>
        {
            options.SecretKey = " sk_env ";
            options.ApiUrl = " https://api.example.com/ ";
        }).Users.GetAsync(Id);
        Assert.Equal($"https://api.example.com/api/users/{Id}", _api.Calls[0].Url.ToString());
        Assert.Equal("Bearer sk_env", _api.Calls[0].Request.Headers.Authorization!.ToString());
    }

    [Fact]
    public async Task Risk_never_stands_in_the_way_of_a_sign_in()
    {
        var heard = new List<Exception>();
        var risk = _api.Client(options => options.OnRiskError = heard.Add).Risk;
        _api.Answers.Enqueue(Lost);
        _api.Answers.Enqueue(Lost);
        Assert.Null(await risk.CheckAsync(SignIn));
        for (var i = 0; i < 3; i++) _api.Answers.Enqueue(() => FakeApi.Refused(401, "No", "X"));
        Assert.Null(await risk.CheckAsync(SignIn));
        await risk.ReportOutcomeAsync(Id, RiskOutcome.Completed);
        await risk.ReportFailureAsync("42");
        var unset = _api.Client(options => (options.SecretKey, options.OnRiskError) = (null, heard.Add));
        Assert.Null(await unset.Risk.CheckAsync(SignIn));
        Assert.Equal(5, heard.Count);
    }

    [Fact]
    public async Task Failed_risk_checks_go_to_the_log()
    {
        var log = new Lines();
        _api.Answers.Enqueue(() => FakeApi.Refused(401, "Invalid API key", "X"));
        var options = new SentinelAuthOptions { SecretKey = "sk_test", HttpClient = new HttpClient(_api) };
        await new SentinelAuthClient(options, log).Risk.CheckAsync(SignIn);
        Assert.Contains("Invalid API key", Assert.Single(log.All));
    }

    private sealed class Lines : ILogger<SentinelAuthClient>
    {
        public List<string> All { get; } = [];

        public IDisposable? BeginScope<T>(T state) where T : notnull => null;

        public bool IsEnabled(LogLevel level) => true;

        public void Log<T>(LogLevel level, EventId id, T state, Exception? error, Func<T, Exception?, string> format) =>
            All.Add($"{format(state, error)} {error?.Message}");
    }

    [Fact]
    public async Task Asks_twice_with_the_same_key_so_that_it_counts_once()
    {
        _api.Answers.Enqueue(Lost);
        Assert.NotNull(await _api.Client().Risk.CheckAsync(SignIn));
        var keys = _api.Calls.Select(call => call.Request.Headers.GetValues("Idempotency-Key").Single()).ToList();
        Assert.Equal(2, keys.Count);
        Assert.Equal(keys[0], keys[1]);
        Assert.InRange(keys[0].Length, 16, 128);
        Assert.Equal("""{"userId":"42","deviceId":"q7Jw2nT0cV5xRk9B","ip":"1.1.1.1"}""", _api.Calls[1].Body);
    }

    [Fact]
    public async Task Sends_the_optional_fields()
    {
        var signIn = SignIn with { UserAgent = "curl", Completed = true };
        await _api.Client().Risk.CheckAsync(signIn, idempotencyKey: new string('k', 16));
        var sent = JsonNode.Parse(_api.Calls[0].Body)!.AsObject().Select(p => p.Key);
        var described = Spec["paths"]!["/api/risk/checks"]!["post"]!["requestBody"]!["content"]!
            ["application/json"]!["schema"]!["properties"]!.AsObject().Select(p => p.Key);
        Assert.Equal(described.Order(), sent.Order());
        Assert.Equal(new string('k', 16), _api.Calls[0].Request.Headers.GetValues("Idempotency-Key").Single());
    }

    [Fact]
    public async Task Does_nothing_for_a_check_without_an_id()
    {
        await _api.Client().Risk.ReportOutcomeAsync(null, RiskOutcome.Completed);
        Assert.Empty(_api.Calls);
    }

    [Fact]
    public async Task Names_the_outcome_as_the_api_does()
    {
        await _api.Client().Risk.ReportOutcomeAsync(Id, RiskOutcome.AccountTakeover);
        Assert.Equal("""{"outcome":"account_takeover"}""", _api.Calls[0].Body);
    }

    [Fact]
    public async Task Throws_when_a_user_couldnt_be_forgotten()
    {
        _api.Answers.Enqueue(() => FakeApi.Refused(500, "No", "X"));
        await Assert.ThrowsAsync<SentinelAuthException>(() => _api.Client().Risk.DeleteUserAsync("42"));
    }
}
