import { Context, Next } from "hono";
import { apiKeyType } from "../lib/api-keys";
import { clientIp, signInSource } from "../lib/client-ip";
import {
  limit,
  ipLayer,
  serverLayer,
  tenantLayer,
  ApiRateLimits,
  Layer,
  RateLimitConfig,
  isRateLimitDisabled,
  SIGN_UP_RATE_LIMITS,
  CUSTOMER_SIGN_UP_RATE_LIMIT,
} from "../lib/rate-limiter";
import { RateLimitError } from "../utils/error";

/**
 * Takes one token from a bucket. Returns the 429 response when it is empty,
 * or null when the request may go on.
 *
 * The X-RateLimit-* headers describe the bucket with the fewest tokens left of
 * those charged so far: the one the caller will hit first.
 */
async function charge(c: Context, layer: Layer): Promise<Response | null> {
  const result = await limit([layer]);

  const shown = c.get("rateLimitRemaining");
  if (!result.allowed || shown === undefined || result.remaining < shown) {
    c.set("rateLimitRemaining", result.remaining);
    c.header("X-RateLimit-Limit", layer.cap.toString());
    c.header("X-RateLimit-Remaining", result.remaining.toString());
    c.header("X-RateLimit-Reset", result.resetInSeconds.toString());
  }
  if (result.allowed) return null;

  c.header("Retry-After", result.resetInSeconds.toString());
  return c.json(
    { error: "Too many requests", retryAfter: result.resetInSeconds },
    429
  );
}

// ─── Layer 3: IP (pre-auth) ───────────────────────────────────────────────────

/**
 * IP-level rate limiter.  Runs BEFORE tenantContext.
 *
 * - Derives the client IP via clientIp() (honours TRUSTED_PROXY_HOPS).
 * - If IP is null: logs a structured warning and calls next() without blocking.
 *   We cannot limit what we cannot identify, but we do not silently succeed.
 * - On denial: returns 429 with Retry-After header.
 */
export function preAuthRateLimit(config: RateLimitConfig) {
  return preAuthLimiter((_c, ip) => ipLayer(config, ip));
}

function preAuthLimiter(layerFor: (c: Context, ip: string) => Layer) {
  return async (c: Context, next: Next): Promise<Response | void> => {
    if (isRateLimitDisabled()) {
      c.header("X-RateLimit-Limit", "Not implied");
      c.header("X-RateLimit-Remaining", "Not implied");
      c.header("X-RateLimit-Reset", "Not implied");
      await next();
      return;
    }

    const ip = clientIp(c);

    if (ip === null) {
      // Log a structured signal — no enumerable IP means we cannot bucket this
      // request at the IP layer.  A real deployment should never reach here if
      // TRUSTED_PROXY_HOPS is configured correctly.
      console.warn(
        JSON.stringify({
          signal: "null_client_ip",
          path: c.req.path,
          method: c.req.method,
          requestId: c.get("requestId") ?? null,
        })
      );
      //Backlog: We need to add this to observability

      await next();
      return;
    }

    const denied = await charge(c, layerFor(c, ip));
    if (denied) return denied;

    await next();
  };
}

/**
 * Whether the request says it comes from a tenant's server: a secret key and
 * no Origin. Only a claim, because the key is not verified yet.
 */
function claimsTenantServer(c: Context): boolean {
  const auth = c.req.header("Authorization");
  return (
    !c.req.header("Origin") &&
    auth !== undefined &&
    auth.startsWith("Bearer ") &&
    apiKeyType(auth.slice(7)) === "secret"
  );
}

/**
 * The IP limiter for /api/*. Requests that claim to come from a tenant's
 * server get the looser server bucket; apiTenantRateLimit settles the claim.
 */
export function apiPreAuthRateLimit(limitsFor: (c: Context) => ApiRateLimits) {
  return preAuthLimiter((c, ip) =>
    claimsTenantServer(c)
      ? serverLayer(limitsFor(c).tenant, ip)
      : ipLayer(limitsFor(c).ip, ip)
  );
}

// ─── Layer 2: Tenant (post-auth) ─────────────────────────────────────────────

/**
 * Tenant-level rate limiter.  Runs AFTER tenantContext has populated
 * c.get("tenantId").
 *
 * Throws a 500-class programmer error if called before tenantContext — this
 * prevents silent mis-ordering of middleware.
 */
export function tenantRateLimit(config: RateLimitConfig) {
  return tenantLimiter((_c, tenantId) => [tenantLayer(config, tenantId)]);
}

/**
 * The tenant limiter for /api/*. Requests that skipped the strict IP limit by
 * claiming to be a server are first held to it here, by the address
 * signInSource() gives.
 */
export function apiTenantRateLimit(limitsFor: (c: Context) => ApiRateLimits) {
  return tenantLimiter((c, tenantId) => {
    const limits = limitsFor(c);
    const source = claimsTenantServer(c) ? signInSource(c) : null;
    const tenant = tenantLayer(limits.tenant, tenantId);
    return source === null ? [tenant] : [ipLayer(limits.ip, source), tenant];
  });
}

function tenantLimiter(layersFor: (c: Context, tenantId: string) => Layer[]) {
  return async (c: Context, next: Next): Promise<Response | void> => {
    if (isRateLimitDisabled()) {
      await next();
      return;
    }

    const tenantId = c.get("tenantId") as string | undefined;
    if (!tenantId) {
      throw new Error(
        "tenantRateLimit: tenantId is not set. " +
          "Ensure tenantContext middleware runs before tenantRateLimit."
      );
    }

    // In order: a caller over their own limit doesn't use up the tenant's.
    for (const layer of layersFor(c, tenantId)) {
      const denied = await charge(c, layer);
      if (denied) return denied;
    }

    await next();
  };
}

// ─── Sign-ups ─────────────────────────────────────────────────────────────────

/** Takes one token from every layer, or throws the 429 a form can show. */
async function chargeSignUp(c: Context, layers: Layer[]): Promise<void> {
  if (isRateLimitDisabled()) return;
  const result = await limit(layers);
  if (result.allowed) return;
  c.header("Retry-After", result.resetInSeconds.toString());
  throw new RateLimitError(result.resetInSeconds);
}

/** Sign-ups to a customer's app. Runs after tenantContext. */
export async function signUpRateLimit(c: Context, next: Next): Promise<void> {
  const source = signInSource(c);
  await chargeSignUp(c, [
    ...(source !== null ? [ipLayer(SIGN_UP_RATE_LIMITS.ip, source)] : []),
    tenantLayer(SIGN_UP_RATE_LIMITS.tenant, c.get("tenantId")),
  ]);
  await next();
}

/** Sign-ups to SentinelAuth itself. */
export async function customerSignUpRateLimit(
  c: Context,
  next: Next
): Promise<void> {
  const ip = clientIp(c);
  if (ip !== null) {
    await chargeSignUp(c, [ipLayer(CUSTOMER_SIGN_UP_RATE_LIMIT, ip)]);
  }
  await next();
}
