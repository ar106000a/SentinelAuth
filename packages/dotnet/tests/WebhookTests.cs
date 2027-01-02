using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http;

namespace SentinelAuth.Tests;

public class WebhookTests
{
    private const string Body = """
        {"type":"user.created","timestamp":"2027-01-20T09:00:00.000Z","data":{"userId":"u-1","email":"ada@example.com","method":"password"}}
        """;
    private static readonly string Secret = SecretOf("the first secret of this app");
    private static readonly string NextSecret = SecretOf("the second secret of this app");

    private static string SecretOf(string text) => "whsec_" + Convert.ToBase64String(Encoding.UTF8.GetBytes(text));

    private static HeaderDictionary Signed(string? secret = null, int secondsAgo = 0)
    {
        var timestamp = (DateTimeOffset.UtcNow.ToUnixTimeSeconds() - secondsAgo).ToString();
        var mac = HMACSHA256.HashData(
            Convert.FromBase64String((secret ?? Secret)[6..]), Encoding.UTF8.GetBytes($"msg_1.{timestamp}.{Body}"));
        return new HeaderDictionary
        {
            ["webhook-id"] = "msg_1",
            ["webhook-timestamp"] = timestamp,
            ["webhook-signature"] = "v1," + Convert.ToBase64String(mac),
        };
    }

    private static WebhookEvent Verify(string body, IHeaderDictionary headers, params string[] secrets) =>
        new SentinelAuthClient(new SentinelAuthOptions { WebhookSecrets = secrets.Length > 0 ? secrets : [Secret] })
            .Webhooks.Verify(Encoding.UTF8.GetBytes(body), headers);

    [Fact]
    public void Returns_the_event_with_the_id_that_tells_repeats_apart()
    {
        var webhook = Verify(Body, Signed());
        Assert.Equal(("msg_1", "user.created", 2027), (webhook.Id, webhook.Type, webhook.Timestamp!.Value.Year));
        Assert.Equal("ada@example.com", webhook.Data.GetProperty("email").GetString());
    }

    [Fact]
    public async Task Reads_a_request()
    {
        var request = new DefaultHttpContext().Request;
        request.Body = new MemoryStream(Encoding.UTF8.GetBytes(Body));
        foreach (var (name, value) in Signed()) request.Headers[name] = value;
        var sentinel = new SentinelAuthClient(new SentinelAuthOptions { WebhookSecrets = [Secret] });
        Assert.Equal("msg_1", (await sentinel.Webhooks.VerifyAsync(request)).Id);
    }

    [Fact]
    public void Agrees_with_the_example_of_the_standard_webhooks_specification()
    {
        // In two parts, so that scanners don't take it for a real one.
        var options = new SentinelAuthOptions { WebhookSecrets = ["whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"] };
        var time = new FakeTime(DateTimeOffset.FromUnixTimeSeconds(1614265330));
        var webhook = new SentinelAuthClient(options, time: time).Webhooks.Verify(
            """{"test": 2432232314}"""u8.ToArray(), new HeaderDictionary
            {
                ["webhook-id"] = "msg_p5jXN8AQM9LWM0D4loKWxJek",
                ["webhook-timestamp"] = "1614265330",
                ["webhook-signature"] = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
            });
        Assert.Equal("msg_p5jXN8AQM9LWM0D4loKWxJek", webhook.Id);
    }

    [Theory]
    [InlineData("webhook-id", "msg_2")]
    [InlineData("webhook-id", "")]
    [InlineData("webhook-signature", "")]
    [InlineData("webhook-signature", "v1,é")]
    [InlineData("webhook-signature", "v1,a")]
    [InlineData("webhook-signature", "v1,")]
    [InlineData("webhook-timestamp", "")]
    [InlineData("webhook-timestamp", "now")]
    [InlineData("webhook-timestamp", "NaN")]
    [InlineData("webhook-timestamp", "99999999999999999999")]
    public void Refuses_changed_headers(string name, string value)
    {
        var headers = Signed();
        headers[name] = value;
        Assert.Throws<WebhookSignatureException>(() => Verify(Body, headers));
    }

    [Fact]
    public void Refuses_what_isnt_from_us()
    {
        var otherVersion = Signed();
        otherVersion["webhook-signature"] = otherVersion["webhook-signature"].ToString().Replace("v1,", "v2,");
        Assert.Throws<WebhookSignatureException>(() => Verify(Body, otherVersion));
        Assert.Throws<WebhookSignatureException>(() => Verify(Body.Replace("u-1", "u-2"), Signed()));
        Assert.Throws<WebhookSignatureException>(() => Verify(Body, Signed(NextSecret)));
        Assert.Throws<WebhookSignatureException>(() => Verify(Body, Signed(secondsAgo: 360)));
        Assert.Throws<WebhookSignatureException>(() => Verify(Body, Signed(secondsAgo: -360)));
        Assert.Throws<WebhookSignatureException>(() => Verify(Body, new HeaderDictionary()));
    }

    [Fact]
    public void Finds_the_right_signature_among_several()
    {
        var headers = Signed();
        headers["webhook-signature"] = $"v1,AAAA v1a,xyz {headers["webhook-signature"]}";
        Assert.Equal("msg_1", Verify(Body, headers).Id);
    }

    [Fact]
    public void Takes_two_secrets_while_one_replaces_the_other()
    {
        Assert.Equal("msg_1", Verify(Body, Signed(Secret), Secret, NextSecret).Id);
        Assert.Equal("msg_1", Verify(Body, Signed(NextSecret), Secret, NextSecret).Id);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("abc")]
    [InlineData("whsec_")]
    [InlineData("whsec_é")]
    public void Asks_for_the_secret(string? secret)
    {
        var options = new SentinelAuthOptions { WebhookSecrets = secret is null ? [] : [secret] };
        var error = Assert.Throws<SentinelAuthConfigException>(
            () => new SentinelAuthClient(options).Webhooks.Verify(Encoding.UTF8.GetBytes(Body), Signed()));
        Assert.Contains("SENTINEL_WEBHOOK_SECRET", error.Message);
    }
}
