from sentinelauth import SentinelAuth

sentinel = SentinelAuth()

user = sentinel.users.find_by_email("ada@example.com")  # or None
if user:
    # Where they are signed in
    for session in sentinel.users.list_sessions(user.id):
        print(session.device)

    sentinel.users.end_all_sessions(user.id)  # signs them out everywhere
    sentinel.users.block(user.id)  # and keeps them out
    sentinel.users.unblock(user.id)

# Every user, newest first, page by page as you go
for user in sentinel.users.all():
    print(user.id, user.email, user.last_login_at)
