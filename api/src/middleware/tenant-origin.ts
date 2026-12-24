import { Context, Next } from "hono";
import { getCookie } from "hono/cookie";
import { ForbiddenError } from "../utils/error";
import { env } from "../config/env";

/**
 * Validates that an Origin header is syntactically a valid http(s) origin
 * (scheme://host[:port], no path, query, fragment, or wildcard).
 */
export function isSyntacticallyValidOrigin(origin: string): boolean {
  if (!origin || origin.includes("*")) return false;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.username || url.password || url.search || url.hash) return false;
    if (url.pathname !== "/" && url.pathname !== "") return false;
    return url.origin.toLowerCase() === origin.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Lets the page that made a request read its answer. Set before the key and the
 * address are checked: otherwise a wrong key or a missing address only shows as
 * "Failed to fetch". The refusal holds nothing secret, no handler has run, and
 * without Allow-Credentials it never applies to requests with cookies.
 */
export function letPageReadAnswer(c: Context): void {
  const origin = c.req.header("Origin");
  c.header("Vary", "Origin");
  if (origin && isSyntacticallyValidOrigin(origin)) {
    c.header("Access-Control-Allow-Origin", origin);
  }
}

const notAllowed = (origin: string) =>
  new ForbiddenError(
    `This app doesn't allow sign-ins from ${origin}. Add that address in the SentinelAuth dashboard, under Settings → Allowed origins.`,
    "ORIGIN_NOT_ALLOWED"
  );

/**
 * Single shared Origin & CORS guard for /api/* routes (Section 7.7).
 * Runs AFTER tenantContext and transportContext.
 *
 * - No Origin header: allowed for non-browser clients UNLESS the request carries
 *   the `sentinel_refresh` cookie (403 ORIGIN_NOT_ALLOWED).
 * - Empty allowedOrigins: in production blocks all browser Origins; outside
 *   production accepts any syntactically valid Origin.
 * - Disallowed Origin: 403 ORIGIN_NOT_ALLOWED, readable by the page, no handler run.
 * - Allowed Origin: sets Access-Control-Allow-Origin, Vary: Origin, and
 *   Access-Control-Allow-Credentials: true iff transportContext.hostMatch.
 */
export async function tenantOriginGuard(c: Context, next: Next) {
  c.header("Vary", "Origin");
  const origin = c.req.header("Origin");

  if (!origin) {
    if (getCookie(c, "sentinel_refresh")) {
      throw new ForbiddenError(
        "Origin header is required when using cookie transport",
        "ORIGIN_NOT_ALLOWED"
      );
    }
    await next();
    return;
  }

  if (!isSyntacticallyValidOrigin(origin)) {
    throw notAllowed(origin);
  }

  const tenantSettings = c.get("tenantSettings") as
    | { allowedOrigins?: string[] }
    | undefined;
  const allowedOrigins = tenantSettings?.allowedOrigins ?? [];

  if (allowedOrigins.length === 0) {
    if (env.NODE_ENV === "production") {
      throw notAllowed(origin);
    }
  } else if (!allowedOrigins.includes(origin.toLowerCase())) {
    throw notAllowed(origin);
  }

  const tCtx = c.get("transportContext");
  c.header("Access-Control-Allow-Origin", origin);
  c.header("Vary", "Origin");
  if (tCtx?.hostMatch) {
    c.header("Access-Control-Allow-Credentials", "true");
  }
  c.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  // Preserving X-Request-ID and Expose-Headers from the existing CORS setup
  // alongside Section 7.7 headers so request tracing and rate-limit headers work in browsers.
  c.header(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, X-User-Token, X-Request-ID"
  );
  c.header(
    "Access-Control-Expose-Headers",
    "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-Request-ID"
  );

  await next();
}
