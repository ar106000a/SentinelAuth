using SentinelAuth;

public class Support(SentinelAuthClient sentinel)
{
    public async Task LockOutAsync(string email)
    {
        var user = await sentinel.Users.FindByEmailAsync(email); // or null
        if (user is null) return;

        // Where they are signed in
        foreach (var session in await sentinel.Users.ListSessionsAsync(user.Id))
        {
            Console.WriteLine(session.Device);
        }

        await sentinel.Users.EndAllSessionsAsync(user.Id); // signs them out everywhere
        await sentinel.Users.BlockAsync(user.Id); // and keeps them out
    }

    public async Task PrintAllAsync()
    {
        // Every user, newest first, page by page as you go
        await foreach (var user in sentinel.Users.AllAsync())
        {
            Console.WriteLine($"{user.Id} {user.Email} {user.LastLoginAt}");
        }
    }
}
