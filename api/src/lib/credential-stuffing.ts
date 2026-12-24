// import { adminDb } from "../db/index.js";
// import { riskLogs } from "../db/schema/risk-logs.js";
import { randomBytes } from "crypto";
import { AuthenticationError } from "../utils/error";
import { redis } from "./redis.js";

// Wrong passwords and codes are counted per source: who signInSource() or, for
// the dashboard, dashboardSource() (client-ip.ts) says the attempt came from.
// That is an IP address, or tenant + visitor's address when a tenant's own
// server passed one on. Codes are counted apart, see codesFrom() there.

// Configuration
const WINDOW_SECONDS = 600; // 10 minute sliding window
const MAX_ATTEMPTS = 20; // max failed attempts per source per window
const BLOCK_DURATION_SECONDS = 1800; // 30 minute block

function stuffingKey(source: string): string {
  return `stuffing:${source}`;
}

function blockKey(source: string): string {
  return `block:${source}`;
}

export async function isSourceBlocked(source: string): Promise<boolean> {
  const blocked = await redis.get(blockKey(source));
  return blocked !== null;
}

export async function recordFailedAttempt(
  source: string,
  email: string
): Promise<void> {
  const key = stuffingKey(source);
  const now = Date.now();
  const windowStart = now - WINDOW_SECONDS * 1000;

  // Sorted set: member = `${unique}:${email}`, score = timestamp
  // Every failed login counts, whichever account it was for. The email is kept
  // so that a person who then signs in can have their own typos forgiven.
  const member = `${now}-${randomBytes(4).toString("hex")}:${email}`;

  const pipeline = redis.pipeline();

  // Add this attempt
  pipeline.zadd(key, now, member);

  // Remove attempts outside the window
  pipeline.zremrangebyscore(key, 0, windowStart);

  // Set TTL so idle keys clean themselves up
  pipeline.expire(key, WINDOW_SECONDS);

  await pipeline.exec();

  // Count failed logins in window
  const attempts = await redis.zcard(key);

  if (attempts >= MAX_ATTEMPTS) {
    // Block this source
    await redis.set(blockKey(source), "1", "EX", BLOCK_DURATION_SECONDS);

    // Clean up the counter — no point keeping it while blocked
    await redis.del(key);

    // Log the detection event — use adminDb so it survives any transaction context
    // await adminDb.insert(riskLogs).values({
    //   tenantId: "system",  // IP-level event, no specific tenant
    //   userId: null,
    //   eventType: "credential_stuffing_detected",
    //   mfaTriggered: false,
    //   ipAddress: ip,
    // });
  }
}

/**
 * Forgives this person's own earlier typos. Failures for other accounts stay:
 * clearing them all would let an attacker start over by signing in to an
 * account of their own.
 */
export async function recordSuccessfulLogin(
  source: string,
  email: string
): Promise<void> {
  const key = stuffingKey(source);
  // At most MAX_ATTEMPTS members: the set is deleted once the block starts.
  const attempts = await redis.zrange(key, 0, -1);
  const own = attempts.filter(
    (member) => member.slice(member.indexOf(":") + 1) === email
  );
  if (own.length > 0) await redis.zrem(key, ...own);
}

const isWrongAnswer = (error: unknown): boolean =>
  error instanceof AuthenticationError;

/**
 * Runs `attempt`: someone entering a password or a code. A wrong one counts
 * against `source`; a right one forgives the earlier mistakes of `who`, the
 * account (or the sign-in) it was for.
 */
export async function countAttempt<T>(
  source: string | null,
  who: string,
  attempt: () => Promise<T>,
  isWrong = isWrongAnswer
): Promise<T> {
  if (source === null) return attempt();
  try {
    const result = await attempt();
    await recordSuccessfulLogin(source, who);
    return result;
  } catch (error) {
    if (isWrong(error)) await recordFailedAttempt(source, who);
    throw error;
  }
}

export async function getBlockTimeRemaining(source: string): Promise<number> {
  const ttl = await redis.ttl(blockKey(source));
  return Math.max(0, ttl);
}
