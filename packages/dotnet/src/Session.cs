using System.Text;

namespace SentinelAuth;

/// <param name="Id">The user's ID.</param>
/// <param name="IsVerified">They confirmed their email address.</param>
public sealed record SessionUser(string Id, string Email, bool IsVerified);

/// <summary>Who is calling, as their access token says.</summary>
/// <param name="Token">The access token itself, for calling your other backends.</param>
/// <param name="ExpiresAt">When the access token expires.</param>
public sealed record Session(SessionUser User, string SessionId, string Token, DateTimeOffset ExpiresAt)
{
    // Without the token, so that it doesn't end up in logs.
    private bool PrintMembers(StringBuilder text)
    {
        text.Append($"User = {User}, SessionId = {SessionId}, ExpiresAt = {ExpiresAt:O}");
        return true;
    }
}
