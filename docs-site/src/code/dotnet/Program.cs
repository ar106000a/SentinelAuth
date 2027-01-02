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
