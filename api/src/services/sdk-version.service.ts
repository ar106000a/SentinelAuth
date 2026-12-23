/**
 * Which versions of our SDK an app's visitors use, so that the dashboard can
 * warn before the owner turns on something an old one can't handle. Since 0.4.0
 * the SDK adds ?sdk=<version> to its requests. A browser that sends none uses an
 * older SDK or its own code, and counts as unknown.
 *
 * The browser sends this, so it can be made up. Use it only for hints.
 */
import type { Context } from "hono";
import { redis } from "../lib/redis";

const VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,20})?$/;
const UNKNOWN = "unknown";
const KEEP_SECONDS = 30 * 24 * 60 * 60;
const KEEP_VERSIONS = 10;

export interface SdkSighting {
  /** null: older than 0.4.0, or not our SDK. */
  version: string | null;
  lastSeenAt: string;
}

const seenKey = (tenantId: string) => `sdk-seen:${tenantId}`;

/** The version the visitor's SDK reports, or null. */
export function sdkVersion(c: Context): string | null {
  const version = c.req.query("sdk") ?? "";
  return VERSION_PATTERN.test(version) ? version : null;
}

/** Never fails: signing in matters more than this note. */
export async function noteSdkVersion(
  tenantId: string,
  version: string | null
): Promise<void> {
  const key = seenKey(tenantId);
  try {
    await redis
      .multi()
      .zadd(key, Date.now(), version ?? UNKNOWN)
      .zremrangebyrank(key, 0, -KEEP_VERSIONS - 1)
      .expire(key, KEEP_SECONDS)
      .exec();
  } catch (error) {
    console.warn(
      JSON.stringify({ signal: "sdk_version_not_noted", error: String(error) })
    );
  }
}

/** The versions used in the last 30 days, the latest first. */
export async function getSdkVersions(tenantId: string): Promise<SdkSighting[]> {
  const rows = await redis.zrange(
    seenKey(tenantId),
    "+inf",
    Date.now() - KEEP_SECONDS * 1000,
    "BYSCORE",
    "REV",
    "WITHSCORES"
  );
  const sightings: SdkSighting[] = [];
  for (let i = 0; i < rows.length; i += 2) {
    sightings.push({
      version: rows[i] === UNKNOWN ? null : rows[i],
      lastSeenAt: new Date(Number(rows[i + 1])).toISOString(),
    });
  }
  return sightings;
}
