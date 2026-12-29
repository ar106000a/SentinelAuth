import { redis } from "./redis";
import { env } from "../config/env";

/** Whether rate limiting is disabled (e.g. in test environments by default). */
export function isRateLimitDisabled(): boolean {
  if (process.env.RATE_LIMIT_DISABLED !== undefined) {
    return process.env.RATE_LIMIT_DISABLED === "true";
  }
  return env.NODE_ENV === "test";
}

// ─── Config ──────────────────────────────────────────────────────────────────

export interface RateLimitConfig {
  /** Human-readable name; becomes part of the Redis key so different configs never share buckets. */
  name: string;
  /** Bucket capacity (maximum tokens). */
  maxTokens: number;
  /** Tokens added per second (continuous refill). Must be > 0. */
  refillRate: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  name: "default",
  maxTokens: 100,
  refillRate: 10, // refills fully in 10 s
};

export const AUTH_RATE_LIMIT: RateLimitConfig = {
  name: "auth",
  maxTokens: 40,
  refillRate: 2, // refills fully in 20 s
};

/** What one address may use, and what a whole app (tenant) may use. */
export interface ApiRateLimits {
  ip: RateLimitConfig;
  tenant: RateLimitConfig;
}

/**
 * Sign-in, sign-up, codes and password resets. An app gets ten times what one
 * address gets, so no single computer can use it up. 20 a second lets all
 * 50,000 monthly users of a Pro app sign in within two hours (two or three
 * requests each), and is about as many password checks as a small server can
 * do, so one app under attack can't slow the others down much.
 */
export const SIGN_IN_RATE_LIMITS: ApiRateLimits = {
  ip: AUTH_RATE_LIMIT,
  tenant: { name: "auth", maxTokens: 400, refillRate: 20 },
};

/**
 * Keeping a session going. Separate from sign-ins because every page load
 * refreshes once. Cheap, and a refresh token can't be guessed, so looser.
 */
export const SESSION_RATE_LIMITS: ApiRateLimits = {
  ip: { name: "session", maxTokens: 100, refillRate: 10 },
  tenant: { name: "session", maxTokens: 1000, refillRate: 100 },
};

/**
 * The risk check API. An app may use as much of it as of our own sign-in,
 * which asks the same risk engine.
 */
export const RISK_CHECK_RATE_LIMITS: ApiRateLimits = {
  ip: { name: "risk", maxTokens: 40, refillRate: 2 },
  tenant: { name: "risk", maxTokens: 400, refillRate: 20 },
};

/**
 * Wrong passwords reported to it. Separate, so that an attack on an app's
 * login doesn't use up the checks of the people who get in.
 */
export const RISK_FAILURE_RATE_LIMITS: ApiRateLimits = {
  ip: { name: "risk_failure", maxTokens: 40, refillRate: 2 },
  tenant: { name: "risk_failure", maxTokens: 400, refillRate: 20 },
};

/**
 * New accounts in customers' apps, on top of the sign-in limits. Every sign-up
 * emails whatever address was typed in, so without this a script could have us
 * email thousands of strangers an hour, and the bounces would stop email for
 * every app. 100 at once, then 100 an hour, leaves room for a class or an
 * office behind one address. The app's own limit covers sign-ups spread over
 * many addresses or sent by its server.
 */
export const SIGN_UP_RATE_LIMITS: ApiRateLimits = {
  ip: { name: "signup", maxTokens: 100, refillRate: 100 / 3600 },
  tenant: { name: "signup", maxTokens: 1000, refillRate: 1000 / 3600 },
};

/** New SentinelAuth customers from one address: 20 at once, then 20 an hour. */
export const CUSTOMER_SIGN_UP_RATE_LIMIT: RateLimitConfig = {
  name: "customer_signup",
  maxTokens: 20,
  refillRate: 20 / 3600,
};

export const MAINT_RATE_LIMIT: RateLimitConfig = {
  name: "maint",
  maxTokens: 200,
  refillRate: 15,
};

export const DOMAIN_VERIFY_RATE_LIMIT: RateLimitConfig = {
  name: "domain_verify",
  maxTokens: 10,
  refillRate: 0.2, // 10 burst, refills 1 every 5s
};

// ─── Layer / Result types ─────────────────────────────────────────────────────

/**
 * One rate-limit bucket that must have a token available for a request to
 * pass. Typically built as:
 *   { key: `ratelimit:<kind>:<limiterName>:<identity>`, cap: ..., refill: ... }
 */
export interface Layer {
  key: string;
  cap: number;
  refill: number;
}

export interface LimitResult {
  allowed: boolean;
  /** Index of the first layer that denied the request (0-based), or null when allowed. */
  failedIndex: number | null;
  /** Lowest remaining token count across all layers (floor 0). */
  remaining: number;
  /** Seconds until a token is available in the failed layer (0 when allowed). */
  resetInSeconds: number;
}

// ─── Lua script ───────────────────────────────────────────────────────────────
//
// KEYS[i]  = full bucket key for layer i (1-indexed in Lua)
// ARGV[1]  = now (Unix seconds, float)
// ARGV[2+] = cap1, refill1, cap2, refill2, ...  (pairs, one per layer)
//
// Pass 1 (read-only): For each key compute the current refilled token count.
//   - A missing bucket starts full (cap tokens).
//   - If any bucket has tokens < 1, immediately return:
//       { 0, layerIndex-1, floor(remaining), resetSeconds }
//     without writing anything.
//
// Pass 2 (write): Every layer passed → deduct 1 token from each bucket,
//   persist updated state, and set a per-key TTL = max(60, ceil(cap/refill)).
//
// Returns an array: { allowed(0|1), failedIndex(0=none), remaining, resetSecs }

const LUA_SCRIPT = `
local n      = #KEYS
local now    = tonumber(ARGV[1])

-- Pass 1: compute refilled token counts, detect first denial
local counts = {}
for i = 1, n do
  local cap    = tonumber(ARGV[1 + (i-1)*2 + 1])
  local refill = tonumber(ARGV[1 + (i-1)*2 + 2])

  local raw        = redis.call('HMGET', KEYS[i], 'tokens', 'last_refill')
  local tokens     = tonumber(raw[1])
  local last_refill = tonumber(raw[2])

  if tokens == nil then
    -- Brand-new bucket — start full
    tokens      = cap
    last_refill = now
  else
    local elapsed = now - last_refill
    if elapsed < 0 then elapsed = 0 end
    tokens = math.min(cap, tokens + elapsed * refill)
    last_refill = now
  end

  counts[i] = { tokens = tokens, cap = cap, refill = refill, last_refill = last_refill }

  if tokens < 1 then
    local reset = math.ceil((1 - tokens) / refill)
    if reset < 0 then reset = 0 end
    return { 0, i - 1, math.floor(tokens), reset }
  end
end

-- Pass 2: all layers have a token — deduct and persist
local min_remaining = math.huge
for i = 1, n do
  local c        = counts[i]
  local new_tok  = c.tokens - 1
  local ttl      = math.ceil(c.cap / c.refill)
  if ttl < 60 then ttl = 60 end

  redis.call('HMSET', KEYS[i], 'tokens', new_tok, 'last_refill', c.last_refill)
  redis.call('EXPIRE', KEYS[i], ttl)

  if new_tok < min_remaining then
    min_remaining = new_tok
  end
end

if min_remaining == math.huge then min_remaining = 0 end
return { 1, 0, math.floor(min_remaining), 0 }
`;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Atomically check and consume one token from every layer.
 *
 * All-or-nothing: if any layer would be denied, NO bucket is written.
 * Layers are evaluated left-to-right; the first denial is reported.
 *
 * @throws if any layer has refill <= 0 (programmer error).
 */
export async function limit(layers: Layer[]): Promise<LimitResult> {
  if (layers.length === 0) {
    return {
      allowed: true,
      failedIndex: null,
      remaining: Infinity,
      resetInSeconds: 0,
    };
  }

  for (const layer of layers) {
    if (layer.refill <= 0) {
      throw new Error(
        `Rate-limit layer "${layer.key}" has refill=${layer.refill}; must be > 0`
      );
    }
  }

  const keys = layers.map((l) => l.key);
  const now = Date.now() / 1000;

  // ARGV layout: [now, cap1, refill1, cap2, refill2, ...]
  const argv: string[] = [now.toString()];
  for (const layer of layers) {
    argv.push(layer.cap.toString(), layer.refill.toString());
  }

  const raw = (await redis.eval(LUA_SCRIPT, keys.length, ...keys, ...argv)) as [
    number,
    number,
    number,
    number,
  ];

  const [allowed, failedIdx, remaining, resetInSeconds] = raw;
  //BackLog: Failed index must go to observability

  return {
    allowed: allowed === 1,
    failedIndex: allowed === 1 ? null : failedIdx,
    remaining: Math.max(0, remaining),
    resetInSeconds,
  };
}

// The bucket may have expired since: then it is full again anyway.
const GIVE_BACK_SCRIPT = `
for i = 1, #KEYS do
  if redis.call('EXISTS', KEYS[i]) == 1 then
    redis.call('HINCRBYFLOAT', KEYS[i], 'tokens', 1)
  end
end
`;

/** Returns what limit() took, for a request that turned out not to count. */
export async function giveBack(layers: Layer[]): Promise<void> {
  await redis.eval(
    GIVE_BACK_SCRIPT,
    layers.length,
    ...layers.map(({ key }) => key)
  );
}

// ─── Key builders (helpers for middleware / handlers) ─────────────────────────

/** Layer 3 — IP-level pre-auth bucket. */
export function ipLayer(config: RateLimitConfig, ip: string): Layer {
  return {
    key: `ratelimit:ip:${config.name}:${ip}`,
    cap: config.maxTokens,
    refill: config.refillRate,
  };
}

/**
 * Layer 3 for a request with a secret key: one server speaks for a whole app,
 * so it may use as much as the app. Its own bucket, because the key is not
 * verified yet at this point.
 */
export function serverLayer(config: RateLimitConfig, ip: string): Layer {
  return {
    key: `ratelimit:server:${config.name}:${ip}`,
    cap: config.maxTokens,
    refill: config.refillRate,
  };
}

/** Layer 2 — Tenant-level post-auth bucket. */
export function tenantLayer(config: RateLimitConfig, tenantId: string): Layer {
  return {
    key: `ratelimit:tenant:${config.name}:${tenantId}`,
    cap: config.maxTokens,
    refill: config.refillRate,
  };
}

/**
 * Layer 1 — Per-email OTP-generation bucket.
 * @param prefix  e.g. "otp-gen-min", "otp-gen-hour", "otp-gen-day"
 * @param scope   tenantId on /api/* routes; literal "tenant-admin" on /tenants/* routes
 * @param email   Already normalized (trim + toLowerCase)
 */
export function otpLayer(
  prefix: string,
  scope: string,
  email: string,
  cap: number,
  refill: number
): Layer {
  return {
    key: `ratelimit:${prefix}:${scope}:${email}`,
    cap,
    refill,
  };
}
