import { sentinel } from "./sentinel.js";

const user = await sentinel.users.findByEmail("ada@example.com"); // or null
if (user) {
  // Where they are signed in
  const sessions = await sentinel.users.listSessions(user.id);
  console.log(sessions.map((session) => session.device));

  await sentinel.users.endAllSessions(user.id); // signs them out everywhere
  await sentinel.users.block(user.id); // and keeps them out
  await sentinel.users.unblock(user.id);
}

// Every user, newest first, page by page as you go
for await (const { id, email, lastLoginAt } of sentinel.users.all()) {
  console.log(id, email, lastLoginAt);
}
