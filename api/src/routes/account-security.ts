import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { Account } from "../services/account";
import {
  changePassword,
  endOtherSessions,
  endSession,
  listSessions,
} from "../services/account-security.service";
import { successResponse } from "../utils/response";
import {
  changePasswordSchema,
  endSessionSchema,
} from "../validators/account-security.validator";
import { noStore, readBody, visitorFor } from "./two-factor";

/**
 * Password and sessions, the same for an app's users and for customers' own
 * dashboard logins. `signedIn` checks the session and sets "sessionId",
 * `accountOf` says whose it is.
 */
export function accountSecurity(
  signedIn: MiddlewareHandler,
  accountOf: (c: Context) => Account
): Hono {
  const routes = new Hono();

  routes.post("/change-password", signedIn, async (c) => {
    const input = await readBody(c, changePasswordSchema);
    const account = accountOf(c);
    await changePassword(
      account,
      c.get("sessionId"),
      input,
      visitorFor(c, account)
    );
    return successResponse(
      c,
      { message: "Password changed. Your other devices were signed out." },
      200
    );
  });

  routes.get("/sessions", noStore, signedIn, async (c) => {
    const sessions = await listSessions(accountOf(c), c.get("sessionId"));
    return successResponse(c, { sessions }, 200);
  });

  routes.post("/sessions/end-others", signedIn, async (c) => {
    const account = accountOf(c);
    const ended = await endOtherSessions(
      account,
      c.get("sessionId"),
      visitorFor(c, account)
    );
    return successResponse(c, { ended }, 200);
  });

  routes.post("/sessions/end", signedIn, async (c) => {
    const { sessionId } = await readBody(c, endSessionSchema);
    const account = accountOf(c);
    await endSession(account, sessionId, visitorFor(c, account));
    return successResponse(c, { message: "That session was ended" }, 200);
  });

  return routes;
}
