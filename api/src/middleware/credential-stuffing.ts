import { Context, Next } from "hono";
import {
  isSourceBlocked,
  getBlockTimeRemaining,
} from "../lib/credential-stuffing.js";
import { RateLimitError } from "../utils/error";
import { env } from "../config/env.js";
import { dashboardSource, signInSource } from "../lib/client-ip.js";
import { isRateLimitDisabled } from "../lib/rate-limiter.js";

/** Sign-ins to customers' apps. */
export const credentialStuffingGuard = blockGuard(signInSource);

/** Customers' own logins to the dashboard. */
export const dashboardLoginGuard = blockGuard(dashboardSource);

function blockGuard(sourceOf: (c: Context) => string | null) {
  return (c: Context, next: Next) => refuseIfBlocked(c, next, sourceOf(c));
}

async function refuseIfBlocked(c: Context, next: Next, source: string | null) {
  // Off in tests unless a test turns the limits on. Production never skips it.
  if (env.NODE_ENV === "test" && isRateLimitDisabled()) {
    await next();
    return;
  }

  // Unknown address, or an app's own server that didn't pass its visitor's:
  // nobody to block, let through. The tenant rate limit still applies.
  if (source === null) {
    await next();
    return;
  }

  const blocked = await isSourceBlocked(source);

  if (blocked) {
    const retryAfter = await getBlockTimeRemaining(source);
    c.header("Retry-After", retryAfter.toString());
    throw new RateLimitError(retryAfter);
  }

  await next();
}
