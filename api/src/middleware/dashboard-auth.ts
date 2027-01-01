import { Next, Context } from "hono";
import { AuthenticationError } from "../utils/error";
import { validateDashboardSession } from "../services/tenant-auth.service";
import type { SessionValidationResult } from "../services/tenant-auth.service";
import { getCookieValues } from "../lib/cookies";

export async function dashboardAuth(c: Context, next: Next) {
  // Usually one value. Several when a stale cookie with another Domain is
  // still in the browser: the first valid session wins, so a leftover dead
  // cookie can't lock the admin out.
  const tokens = getCookieValues(c.req.header("Cookie"), "dashboard_session");
  if (tokens.length === 0) {
    throw new AuthenticationError("No session cookie found. Please log in.");
  }

  let session: SessionValidationResult | null = null;
  let lastError: unknown = null;
  for (const token of tokens) {
    try {
      // validateDashboardSession checks existence, expiry and the tenant.
      session = await validateDashboardSession(token);
      break;
    } catch (err) {
      if (!(err instanceof AuthenticationError)) throw err;
      lastError = err;
    }
  }
  if (!session) throw lastError;

  c.set("sessionId", session.sessionId);
  c.set("tenantId", session.tenantId);
  c.set("tenantName", session.tenantName);
  c.set("tenantSettings", session.settings);
  await next();
}
