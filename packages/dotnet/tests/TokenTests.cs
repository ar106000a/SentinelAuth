using System.Security.Cryptography;
using System.Text;

namespace SentinelAuth.Tests;

public class TokenTests
{
    private static readonly SigningKey Mine = new("a");
    private static readonly SigningKey Other = new("b");

    [Fact]
    public async Task Says_whose_token_it_is()
    {
        var token = Mine.Token();
        var session = await FakeApi.WithKeys(Mine).Client().VerifyTokenAsync(token);
        Assert.NotNull(session);
        Assert.Equal(new SessionUser("u-1", "ada@example.com", true), session.User);
        Assert.Equal("s-1", session.SessionId);
        Assert.Equal(token, session.Token);
        Assert.InRange(session.ExpiresAt, DateTimeOffset.UtcNow.AddSeconds(880), DateTimeOffset.UtcNow.AddSeconds(901));
        Assert.DoesNotContain(token, session.ToString());
    }

    [Fact]
    public async Task Refuses_everything_that_isnt_a_good_token_of_this_app()
    {
        var parts = Mine.Token().Split('.');
        // Signed with the public key, as if it were a shared password.
        var hs = $"{SigningKey.Part(new { alg = "HS256", kid = "a" })}.{parts[1]}";
        var mac = HMACSHA256.HashData(Encoding.ASCII.GetBytes(Mine.Modulus), Encoding.ASCII.GetBytes(hs));
        var forged = SigningKey.Part(new { sub = "u-2", iss = "sentinelauth", exp = 9999999999 });
        var bad = new Dictionary<string, string>
        {
            ["empty"] = "",
            ["not a token"] = "abc",
            ["dots"] = "..",
            ["not ASCII"] = "é.é.é",
            ["expired"] = Mine.Token(-60),
            ["another app's"] = Other.Token(),
            ["another key under our name"] = new SigningKey("a").Token(),
            ["another issuer's"] = Mine.Token(issuer: "someone-else"),
            ["without an end"] = Mine.Token(leaveOut: "exp"),
            ["without a user"] = Mine.Token(leaveOut: "sub"),
            ["changed"] = $"{parts[0]}.{forged}.{parts[2]}",
            ["unsigned"] = $"{SigningKey.Part(new { alg = "none", kid = "a" })}.{parts[1]}.",
            ["confused"] = $"{hs}.{SigningKey.Encode(mac)}",
            ["strange key ID"] = $"{SigningKey.Part(new { alg = "RS256", kid = new[] { "a" } })}.{parts[1]}.{parts[2]}",
        };
        var client = FakeApi.WithKeys(Mine).Client();
        foreach (var (what, token) in bad)
        {
            Assert.True(await client.VerifyTokenAsync(token) is null, what);
        }
        Assert.NotNull(await client.VerifyTokenAsync(Mine.Token()));
    }

    [Fact]
    public async Task Throws_when_the_keys_cant_be_loaded()
    {
        var api = new FakeApi();
        api.Break();
        var error = await Assert.ThrowsAsync<SentinelAuthException>(
            () => api.Client().VerifyTokenAsync(Mine.Token()));
        Assert.Equal("NO_KEYS", error.Code);
        api.Usual = _ => throw new HttpRequestException("lost");
        await Assert.ThrowsAsync<SentinelAuthException>(() => api.Client().VerifyTokenAsync(Mine.Token()));
        api.Usual = _ => FakeApi.Json(200, "<html>");
        await Assert.ThrowsAsync<SentinelAuthException>(() => api.Client().VerifyTokenAsync(Mine.Token()));
    }

    [Fact]
    public async Task Loads_the_keys_once_for_many_tokens()
    {
        var api = FakeApi.WithKeys(Mine);
        api.Delay = TimeSpan.FromMilliseconds(50);
        var client = api.Client();
        var token = Mine.Token();
        var sessions = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => client.VerifyTokenAsync(token)));
        Assert.All(sessions, Assert.NotNull);
        Assert.Single(api.Calls);
    }

    [Fact]
    public async Task Waiting_requests_share_a_failure_instead_of_trying_one_by_one()
    {
        var api = new FakeApi { Delay = TimeSpan.FromMilliseconds(50) };
        api.Break();
        var client = api.Client();
        await Task.WhenAll(Enumerable.Range(0, 8).Select(_ =>
            Assert.ThrowsAsync<SentinelAuthException>(() => client.VerifyTokenAsync(Mine.Token()))));
        Assert.InRange(api.Calls.Count, 1, 2);
    }

    [Fact]
    public async Task Follows_a_new_signing_key_and_forgets_the_old_one()
    {
        var time = new FakeTime(DateTimeOffset.UtcNow);
        var api = FakeApi.WithKeys(Mine);
        var client = api.Client(time: time);
        Assert.NotNull(await client.VerifyTokenAsync(Mine.Token()));
        api.Publish(Other);
        // Strangers' key IDs must not make us load again and again.
        Assert.Null(await client.VerifyTokenAsync(Other.Token()));
        Assert.Single(api.Calls);
        time.Pass(31);
        Assert.NotNull(await client.VerifyTokenAsync(Other.Token()));
        Assert.Null(await client.VerifyTokenAsync(Mine.Token()));
    }

    [Fact]
    public async Task Old_keys_end_even_when_nobody_uses_the_new_one()
    {
        var time = new FakeTime(DateTimeOffset.UtcNow);
        var api = FakeApi.WithKeys(Mine);
        var client = api.Client(time: time);
        Assert.NotNull(await client.VerifyTokenAsync(Mine.Token()));
        api.Publish(Other);
        time.Pass(601);
        Assert.Null(await client.VerifyTokenAsync(Mine.Token(3600)));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not an address")]
    public async Task Says_which_setting_is_missing(string? url)
    {
        var client = new FakeApi().Client(options => options.JwksUrl = url);
        var error = await Assert.ThrowsAsync<SentinelAuthConfigException>(() => client.VerifyTokenAsync("x"));
        Assert.Contains("SENTINEL_JWKS_URL", error.Message);
    }

    [Fact]
    public async Task Reads_the_header()
    {
        var client = FakeApi.WithKeys(Mine).Client();
        var token = Mine.Token();
        foreach (var good in new[] { $"Bearer {token}", $"bearer {token}", $"Bearer  {token}" })
        {
            Assert.Equal("u-1", (await client.AuthenticateAsync(good))?.User.Id);
        }
        foreach (var bad in new[] { null, "", "Bearer", "Bearer ", token, $"Basic {token}", $"Bearer {token} x" })
        {
            Assert.Null(await client.AuthenticateAsync(bad));
        }
    }

    [Fact]
    public async Task Takes_only_rsa_keys_from_the_key_server()
    {
        var api = new FakeApi();
        api.Publish(new { kty = "new", kid = "z" }, Mine);
        Assert.NotNull(await api.Client().VerifyTokenAsync(Mine.Token()));
    }
}
