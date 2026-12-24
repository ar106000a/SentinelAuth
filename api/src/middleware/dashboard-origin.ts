import { Context, Next } from "hono";
import { env } from "../config/env";
import { ForbiddenError } from "../utils/error";

/**
 * Only the dashboard's own pages may change something with a customer's
 * session cookie. SameSite=Strict keeps the cookie from other websites, but to
 * a browser our other subdomains are the same site, and a plain form or a
 * text/plain request is sent without asking us first (no CORS preflight).
 *
 * A browser always says where such a request comes from, in Origin or in
 * Sec-Fetch-Site. One with neither comes from a script, which has the cookie
 * only if its owner put it there.
 */
export async function dashboardOriginGuard(c: Context, next: Next) {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("Origin");
    const site = c.req.header("Sec-Fetch-Site") ?? "none";
    const fromDashboard =
      origin !== undefined
        ? env.DASHBOARD_ORIGINS.includes(origin)
        : site === "same-origin" || site === "none";
    if (!fromDashboard) {
      throw new ForbiddenError(
        "This request didn't come from the dashboard",
        "ORIGIN_NOT_ALLOWED"
      );
    }
  }
  await next();
}
