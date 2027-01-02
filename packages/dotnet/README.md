# SentinelAuth.AspNetCore

SentinelAuth for your own backend in .NET: check who is calling in ASP.NET Core,
manage your users, score sign-ins and verify webhooks.

```bash
dotnet add package SentinelAuth.AspNetCore
```

.NET 10 or later.

## Settings

Environment variables, or any other source of your configuration:

```bash
SENTINEL_JWKS_URL=https://api.sentinelauth.org/tenants/your-tenant-id/.well-known/jwks.json
SENTINEL_SECRET_KEY=sk_your_key
SENTINEL_WEBHOOK_SECRET=whsec_your_secret
```

They are in your SentinelAuth dashboard. You need only those you use: the JWKS URL
for tokens, the secret key for users and risk checks, the webhook secret for
webhooks. The secret key can read and delete all your users: keep it on the server.

## Who is calling

```csharp
using System.Security.Claims;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSentinelAuth();
var app = builder.Build();

app.MapGet("/me", (ClaimsPrincipal user) => new
{
    id = user.FindFirstValue("sub"),
    email = user.FindFirstValue("email"),
}).RequireAuthorization();

app.Run();
```

Tokens are checked on your server with your app's public keys, without a request to
us each time. A blocked user's token stays valid until it expires, 15 minutes at
most.

## Users, risk checks, webhooks

`AddSentinelAuth()` also adds a `SentinelAuthClient`:

```csharp
var ada = await sentinel.Users.FindByEmailAsync("ada@example.com");
if (ada is not null) await sentinel.Users.BlockAsync(ada.Id);

await foreach (var user in sentinel.Users.AllAsync()) Console.WriteLine(user.Email);

// For apps that keep their own login. Never throws; null when we can't be reached.
var risk = await sentinel.Risk.CheckAsync(new SignIn(userId, deviceId, ip));

// Before anything else reads the body. Throws if it isn't ours.
var webhook = await sentinel.Webhooks.VerifyAsync(request);
```

## More

- [This package](https://docs.sentinelauth.org/backend/aspnet-core/)
- [Manage users](https://docs.sentinelauth.org/backend/users/)
- [Risk check](https://docs.sentinelauth.org/guides/risk-check/)
- [Webhooks](https://docs.sentinelauth.org/guides/webhooks/)
- [Every endpoint](https://docs.sentinelauth.org/api/)

## License

MIT
