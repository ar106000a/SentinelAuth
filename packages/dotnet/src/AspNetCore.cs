using System.Runtime.ExceptionServices;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using SentinelAuth;

namespace SentinelAuth
{
    public static class SentinelAuthDefaults
    {
        /// <summary>For apps with several ways to sign in.</summary>
        public const string AuthenticationScheme = "SentinelAuth";
    }

    /// <summary>Answers "who is calling?" for <c>RequireAuthorization()</c> and <c>[Authorize]</c>.</summary>
    internal sealed class SentinelAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        SentinelAuthClient sentinel) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var header = Request.Headers.Authorization.ToString();
            if (!header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return AuthenticateResult.NoResult();
            Session? session;
            try
            {
                session = await sentinel.AuthenticateAsync(header, Context.RequestAborted);
            }
            catch (Exception error) when (error is SentinelAuthException or SentinelAuthConfigException)
            {
                // Thrown below, and only where somebody has to be signed in.
                return AuthenticateResult.Fail(error);
            }
            if (session is null) return AuthenticateResult.Fail("The access token is expired, changed or not from this app.");

            Context.Features.Set(session);
            var identity = new ClaimsIdentity(
                [
                    new Claim("sub", session.User.Id),
                    new Claim("email", session.User.Email),
                    new Claim("isVerified", session.User.IsVerified ? "true" : "false", ClaimValueTypes.Boolean),
                    new Claim("sessionId", session.SessionId),
                ],
                Scheme.Name,
                nameType: "email",
                roleType: ClaimTypes.Role);
            return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name));
        }

        protected override async Task HandleChallengeAsync(AuthenticationProperties properties)
        {
            var result = await HandleAuthenticateOnceSafeAsync();
            if (result.Failure is SentinelAuthException or SentinelAuthConfigException)
            {
                // Not a 401: it says nothing about the person calling.
                ExceptionDispatchInfo.Throw(result.Failure);
            }
            Response.StatusCode = StatusCodes.Status401Unauthorized;
            Response.Headers.WWWAuthenticate = "Bearer";
            await Response.WriteAsJsonAsync(new { error = "Sign in first" }, Context.RequestAborted);
        }
    }
}

namespace Microsoft.Extensions.DependencyInjection
{
    public static class SentinelAuthExtensions
    {
        /// <summary>
        /// Adds <see cref="SentinelAuthClient"/>, and our access tokens as a way to sign in, with the
        /// settings SENTINEL_JWKS_URL, SENTINEL_SECRET_KEY and SENTINEL_WEBHOOK_SECRET. A missing one is
        /// named in an exception when it is first needed.
        /// </summary>
        public static IServiceCollection AddSentinelAuth(
            this IServiceCollection services, Action<SentinelAuthOptions>? configure = null)
        {
            services.AddOptions<SentinelAuthOptions>().Configure<IConfiguration>((options, configuration) =>
            {
                options.SecretKey = configuration["SENTINEL_SECRET_KEY"];
                options.JwksUrl = configuration["SENTINEL_JWKS_URL"];
                if (configuration["SENTINEL_WEBHOOK_SECRET"] is { Length: > 0 } secret) options.WebhookSecrets = [secret];
                if (configuration["SENTINEL_API_URL"] is { Length: > 0 } url) options.ApiUrl = url;
                configure?.Invoke(options);
            });
            services.TryAddSingleton(provider => new SentinelAuthClient(
                provider.GetRequiredService<IOptions<SentinelAuthOptions>>().Value,
                provider.GetService<ILogger<SentinelAuthClient>>()));
            services.AddAuthorization();
            services.AddAuthentication().AddScheme<AuthenticationSchemeOptions, SentinelAuthHandler>(
                SentinelAuthDefaults.AuthenticationScheme, null);
            return services;
        }
    }
}

namespace Microsoft.AspNetCore.Http
{
    public static class SentinelAuthHttpContextExtensions
    {
        /// <summary>Who is calling, or null. Also for routes that are open to everyone.</summary>
        public static SentinelAuth.Session? GetSentinelSession(this HttpContext context) =>
            context.Features.Get<SentinelAuth.Session>();
    }
}
