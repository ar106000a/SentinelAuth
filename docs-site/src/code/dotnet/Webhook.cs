using SentinelAuth;

public static class Webhook
{
    // In Program.cs: app.MapPost("/webhooks/sentinel", Webhook.ReceiveAsync);
    public static async Task<IResult> ReceiveAsync(
        HttpRequest request, SentinelAuthClient sentinel, YourDatabase database)
    {
        WebhookEvent webhook;
        try
        {
            webhook = await sentinel.Webhooks.VerifyAsync(request);
        }
        catch (WebhookSignatureException)
        {
            return Results.BadRequest();
        }

        // The same event can come twice. Do nothing the second time.
        var isNew = await database.SaveEventIdAsync(webhook.Id);
        if (isNew && webhook.Type == "user.created")
        {
            await database.CreateProfileAsync(
                webhook.Data.GetProperty("userId").GetString()!,
                webhook.Data.GetProperty("email").GetString()!);
        }
        return Results.NoContent();
    }
}
