/** Users, for the customer's own server. The dashboard has the same actions. */
import { Hono, type Context } from "hono";
import { clientIp, userAgent } from "../lib/client-ip";
import { tenantServerOnly } from "../middleware/tenant-server";
import {
  endOtherSessions,
  endSession,
  listSessions,
} from "../services/account-security.service";
import {
  gdprDeleteUser,
  setUserBlocked,
} from "../services/user-management.service";
import { getUser, listUsers } from "../services/users-api.service";
import { ValidationError } from "../utils/error";
import { successResponse } from "../utils/response";
import { usersQuerySchema } from "../validators/users-api.validator";

const usersApi = new Hono();

usersApi.use("*", tenantServerOnly("The users API"));

/** The customer's server, for the audit log. */
const caller = (c: Context) => ({
  ipAddress: clientIp(c),
  userAgent: userAgent(c),
});

/** Throws a 404 unless it is a user of this app. */
async function accountOf(c: Context) {
  const tenantId: string = c.get("tenantId");
  const { id } = await getUser(tenantId, c.req.param("id") ?? "");
  return { tenantId, userId: id };
}

/** No session of the user asks, so none of them is the current one. */
const NO_SESSION = "";

usersApi.get("/", async (c) => {
  const query = usersQuerySchema.safeParse(c.req.query());
  if (!query.success) {
    throw new ValidationError(
      query.error.issues.map(({ message }) => message).join(", ")
    );
  }
  return successResponse(c, await listUsers(c.get("tenantId"), query.data));
});

usersApi.get("/:id", async (c) =>
  successResponse(c, await getUser(c.get("tenantId"), c.req.param("id")))
);

usersApi.delete("/:id", async (c) => {
  const { userId } = await gdprDeleteUser(c.get("tenantId"), c.req.param("id"));
  return successResponse(c, { id: userId, deleted: true });
});

for (const blocked of [true, false]) {
  usersApi.post(`/:id/${blocked ? "block" : "unblock"}`, async (c) => {
    const tenantId = c.get("tenantId");
    const id = c.req.param("id") ?? "";
    await setUserBlocked(tenantId, id, blocked, caller(c));
    return successResponse(c, await getUser(tenantId, id));
  });
}

usersApi.get("/:id/sessions", async (c) => {
  const open = await listSessions(await accountOf(c), NO_SESSION);
  return successResponse(c, {
    sessions: open.map(({ current: _, ...session }) => session),
  });
});

usersApi.delete("/:id/sessions", async (c) => {
  const account = await accountOf(c);
  const ended = await endOtherSessions(account, NO_SESSION, caller(c));
  return successResponse(c, { ended });
});

usersApi.delete("/:id/sessions/:sessionId", async (c) => {
  await endSession(await accountOf(c), c.req.param("sessionId"), caller(c));
  return successResponse(c, { ended: 1 });
});

export default usersApi;
