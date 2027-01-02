import type { MiddlewareHandler } from "hono";
import type { SentinelAuth, Session } from "./index";

/** Hono middleware: sets `c.get("auth")`, or answers 401. */
export const requireAuth =
  (
    sentinel: SentinelAuth
  ): MiddlewareHandler<{ Variables: { auth: Session } }> =>
  async (c, next) => {
    const session = await sentinel.authenticate(c.req.raw);
    if (!session) {
      return c.json({ error: "Sign in first" }, 401, {
        "WWW-Authenticate": "Bearer",
      });
    }
    c.set("auth", session);
    await next();
  };
