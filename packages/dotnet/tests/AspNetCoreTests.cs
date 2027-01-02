using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace SentinelAuth.Tests;

public class AspNetCoreTests
{
    private static readonly SigningKey Mine = new("a");
    private static readonly SigningKey Other = new("b");

    private static async Task<HttpClient> App(
        FakeApi api, string? jwksUrl = FakeApi.JwksUrl, Action<IServiceCollection>? more = null)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Logging.ClearProviders();
        builder.Configuration.AddInMemoryCollection(
            new Dictionary<string, string?> { ["SENTINEL_JWKS_URL"] = jwksUrl });
        builder.Services.AddSentinelAuth(options => options.HttpClient = new HttpClient(api));
        more?.Invoke(builder.Services);
        var app = builder.Build();
        app.MapGet("/", () => "hello");
        app.MapGet("/me", (ClaimsPrincipal user, HttpContext context) => new
        {
            id = user.FindFirstValue("sub"),
            email = user.Identity!.Name,
            verified = user.FindFirstValue("isVerified"),
            session = user.FindFirstValue("sessionId"),
            same = context.GetSentinelSession()!.User.Id,
        }).RequireAuthorization(policy => policy
            .AddAuthenticationSchemes(SentinelAuthDefaults.AuthenticationScheme)
            .RequireAuthenticatedUser());
        app.MapGet("/default", () => "in").RequireAuthorization();
        await app.StartAsync();
        return app.GetTestClient();
    }

    private static async Task<(HttpStatusCode Status, string Body, string Challenge)> Get(
        HttpClient app, string path, string? authorization)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, path);
        if (authorization is not null) request.Headers.TryAddWithoutValidation("Authorization", authorization);
        var answer = await app.SendAsync(request);
        return (answer.StatusCode, await answer.Content.ReadAsStringAsync(), answer.Headers.WwwAuthenticate.ToString());
    }

    [Fact]
    public async Task Lets_signed_in_users_through_and_nobody_else()
    {
        var app = await App(FakeApi.WithKeys(Mine));
        var good = await Get(app, "/me", $"Bearer {Mine.Token()}");
        Assert.Equal(HttpStatusCode.OK, good.Status);
        Assert.Equal(
            """{"id":"u-1","email":"ada@example.com","verified":"true","session":"s-1","same":"u-1"}""", good.Body);
        Assert.Equal(HttpStatusCode.OK, (await Get(app, "/default", $"Bearer {Mine.Token()}")).Status);

        foreach (var header in new[]
        {
            null, "Bearer abc", $"Bearer {Mine.Token(-60)}", $"Bearer {Other.Token()}", $"Basic {Mine.Token()}",
        })
        {
            foreach (var path in new[] { "/me", "/default" })
            {
                var bad = await Get(app, path, header);
                Assert.Equal((HttpStatusCode.Unauthorized, """{"error":"Sign in first"}""", "Bearer"), bad);
            }
        }
    }

    [Fact]
    public async Task Isnt_a_401_when_the_keys_cant_be_loaded()
    {
        var api = new FakeApi();
        api.Break();
        var app = await App(api);
        await Assert.ThrowsAsync<SentinelAuthException>(() => Get(app, "/me", $"Bearer {Mine.Token()}"));
        // Open pages don't depend on us.
        Assert.Equal(HttpStatusCode.OK, (await Get(app, "/", $"Bearer {Mine.Token()}")).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Get(app, "/me", null)).Status);
    }

    [Fact]
    public async Task Names_a_missing_setting_when_it_is_needed()
    {
        var app = await App(FakeApi.WithKeys(Mine), jwksUrl: null);
        Assert.Equal(HttpStatusCode.OK, (await Get(app, "/", null)).Status);
        await Assert.ThrowsAsync<SentinelAuthConfigException>(() => Get(app, "/me", $"Bearer {Mine.Token()}"));
    }

    [Fact]
    public async Task Leaves_the_apps_own_sign_in_alone()
    {
        var app = await App(FakeApi.WithKeys(Mine), more: services => services
            .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie());
        Assert.Equal(HttpStatusCode.OK, (await Get(app, "/me", $"Bearer {Mine.Token()}")).Status);
        // The default is the cookie, as the app said.
        Assert.NotEqual(HttpStatusCode.OK, (await Get(app, "/default", $"Bearer {Mine.Token()}")).Status);
    }

    [Fact]
    public void Reads_the_settings_and_lets_code_change_them()
    {
        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["SENTINEL_SECRET_KEY"] = "sk_env",
                ["SENTINEL_JWKS_URL"] = "https://a.test",
                ["SENTINEL_WEBHOOK_SECRET"] = "whsec_YQ==",
                ["SENTINEL_API_URL"] = "https://b.test",
            }).Build());
        services.AddLogging();
        SentinelAuthOptions? seen = null;
        services.AddSentinelAuth(options =>
        {
            seen = options;
            options.ApiUrl = "https://c.test";
        });
        using var provider = services.BuildServiceProvider();
        Assert.Same(
            provider.GetRequiredService<SentinelAuthClient>(), provider.GetRequiredService<SentinelAuthClient>());
        Assert.Equal(
            ("sk_env", "https://a.test", "whsec_YQ==", "https://c.test"),
            (seen!.SecretKey, seen.JwksUrl, seen.WebhookSecrets.Single(), seen.ApiUrl));
    }
}
