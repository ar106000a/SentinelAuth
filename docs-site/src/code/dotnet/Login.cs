using SentinelAuth;

public record LoginForm(string Email, string Password);

public static class Login
{
    // In Program.cs: app.MapPost("/login", Login.SignInAsync);
    public static async Task<IResult> SignInAsync(
        LoginForm form, HttpContext context, SentinelAuthClient sentinel, YourUsers users)
    {
        var user = await users.FindAsync(form.Email);
        if (user is null || !users.PasswordIsRight(user, form.Password))
        {
            if (user is not null) await sentinel.Risk.ReportFailureAsync(user.Id);
            return Results.Json(new { error = "Wrong email or password" }, statusCode: 401);
        }

        // The same browser keeps the same ID. Replace anything you didn't make.
        var deviceId = Guid.TryParse(context.Request.Cookies["device_id"], out var known)
            ? known.ToString()
            : Guid.NewGuid().ToString();
        context.Response.Cookies.Append("device_id", deviceId, new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Lax,
            MaxAge = TimeSpan.FromDays(400),
        });

        var ip = context.Connection.RemoteIpAddress!.ToString();
        await sentinel.Risk.CheckAsync(new SignIn(user.Id, deviceId, ip)
        {
            UserAgent = context.Request.Headers.UserAgent,
            Completed = true,
        });

        await users.StartSessionAsync(context, user);
        return Results.Ok(new { ok = true });
    }
}
