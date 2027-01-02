import type { MiddlewareHandler } from "hono";
import { ForbiddenError } from "../utils/error";

/**
 * Only for the customer's own server. A secret key that may still be in an
 * app's public JavaScript (see tenantContext) doesn't count.
 */
export const tenantServerOnly =
  (what: string): MiddlewareHandler =>
  async (c, next) => {
    if (!c.get("isTenantServer")) {
      throw new ForbiddenError(
        `${what} only works from your server, with a secret key that was never used in a browser. Roll the secret key in the dashboard if yours was.`,
        "SECRET_KEY_REQUIRED"
      );
    }
    await next();
  };
