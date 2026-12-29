/**
 * risk-check.service.ts
 *
 * Scores sign-ins of apps that have their own login (routes/risk.ts). It only
 * reports: nothing here lets anyone in or keeps anyone out.
 *
 *   - A user's history is the app's own earlier checks with `learned` set.
 *     There is no other copy, so deleting checks deletes what they taught.
 *   - Without a history, or without the engine, the score is null. Never a
 *     made-up number.
 */
import { randomUUID } from "crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import { RISK_CHECKS_PER_MONTH } from "../config/plans";
import * as schema from "../db/schema";
import { riskChecks, tenantUsage, type RiskCheck } from "../db/schema";
import { withTenant } from "../db/with-tenant";
import { isPrivateIp, subscriberOf } from "../lib/client-ip";
import { computeGeoVelocity, isImpossibleTravel } from "../lib/geo-velocity";
import { lookupIp, onlySameCountryKnown } from "../lib/geoip";
import { computeHourFamiliarity } from "../lib/hour-familiarity";
import { redis } from "../lib/redis";
import {
  clearVelocityFlag,
  isVelocityAnomalyFlagged,
  recordLoginAttempt,
} from "../lib/velocity-anomaly";
import { sha256 } from "../utils/crypto";
import { ConflictError, NotFoundError } from "../utils/error";
import { isUuid } from "../utils/sql";
import type { RiskCheckInput, RiskOutcome } from "../validators/risk.validator";
import { usageMonth } from "./billing.service";
import {
  assembleFeatureVector,
  getRiskScore,
  type LoginFeatureVector,
} from "./risk.service";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How many of the user's last sign-ins a new one is compared with. */
const HISTORY_SIZE = 200;
/** From here on the usual hours count fully (lib/hour-familiarity.ts). */
const ENOUGH_HISTORY = 10;
/** The app's server waits for us, so shorter than for our own sign-ins. */
const ENGINE_TIMEOUT_MS = 1000;
/** A sign-in with this score teaches nothing unless the user confirmed it. */
export const RISKY_SCORE = 0.7;
const OUTCOME_WINDOW_MS = 7 * DAY_MS;

export type RiskCheckStatus =
  | "scored"
  | "no_history"
  | "engine_unavailable"
  | "limit_reached";

export interface RiskCheckResult {
  /** Null when nothing was stored: over the monthly limit. */
  id: string | null;
  score: number | null;
  status: RiskCheckStatus;
  /** What was unusual. Facts about the sign-in, not reasons for the score. */
  signals: string[];
  history: "none" | "short" | "enough";
  /** What the score had to do without. */
  missing: string[];
  modelVersion: string | null;
}

const toResult = (row: RiskCheck): RiskCheckResult => ({
  id: row.id,
  score: row.score,
  status: row.status as RiskCheckStatus,
  signals: row.signals,
  history: row.history as RiskCheckResult["history"],
  missing: row.missing,
  modelVersion: row.modelVersion,
});

const dbOf = (client: PoolClient) => drizzle(client, { schema });

/** The app's user in Redis keys: any text becomes one of fixed length. */
const redisUser = (userId: string) => sha256(`risk-user:${userId}`);

// ─── Wrong passwords ──────────────────────────────────────────────────────────

const failuresKey = (tenantId: string, userId: string) =>
  `risk_failures:${tenantId}:${redisUser(userId)}`;
/** Far more than the model tells apart; keeps the list short under attack. */
const MAX_FAILURES_KEPT = 50;

/** Only counted, for an hour. No row: an attack must not fill the database. */
export async function reportFailure(
  tenantId: string,
  userId: string
): Promise<void> {
  const key = failuresKey(tenantId, userId);
  await redis
    .pipeline()
    .zadd(key, Date.now(), randomUUID())
    .zremrangebyrank(key, 0, -(MAX_FAILURES_KEPT + 1))
    .expire(key, HOUR_MS / 1000)
    .exec();
}

const recentFailures = (tenantId: string, userId: string) =>
  redis.zcount(failuresKey(tenantId, userId), Date.now() - HOUR_MS, "+inf");

// ─── Checks ───────────────────────────────────────────────────────────────────

type PastSignIn = Pick<
  RiskCheck,
  "createdAt" | "deviceHash" | "ipAddress" | "geoLat" | "geoLng"
>;

/** The user's last sign-ins that we learned from, newest first. */
const historyOf = (
  client: PoolClient,
  tenantId: string,
  userId: string
): Promise<PastSignIn[]> =>
  dbOf(client)
    .select({
      createdAt: riskChecks.createdAt,
      deviceHash: riskChecks.deviceHash,
      ipAddress: riskChecks.ipAddress,
      geoLat: riskChecks.geoLat,
      geoLng: riskChecks.geoLng,
    })
    .from(riskChecks)
    .where(
      and(
        eq(riskChecks.tenantId, tenantId),
        eq(riskChecks.userId, userId),
        riskChecks.learned
      )
    )
    .orderBy(desc(riskChecks.createdAt))
    .limit(HISTORY_SIZE);

const historyLabel = (signIns: number): RiskCheckResult["history"] =>
  signIns === 0 ? "none" : signIns < ENOUGH_HISTORY ? "short" : "enough";

function featuresOf(
  now: Date,
  input: RiskCheckInput,
  deviceHash: string,
  past: PastSignIn[],
  counted: { manyAddresses: boolean; failures: number }
): LoginFeatureVector {
  const here = lookupIp(input.ip);
  const [last] = past;
  const hours: number[] = new Array(24).fill(0);
  for (const { createdAt } of past) hours[createdAt.getUTCHours()]++;
  const loginHour = now.getUTCHours();
  const place = (text: string | null | undefined) =>
    text ? parseFloat(text) : null;

  return assembleFeatureVector({
    ipAddress: input.ip,
    userAgent: input.userAgent ?? "",
    fingerprint: deviceHash,
    loginHour,
    hourFrequencyScore: computeHourFamiliarity(hours, loginHour),
    geoLat: here?.lat ?? null,
    geoLng: here?.lng ?? null,
    geoVelocityKmh: onlySameCountryKnown(last?.ipAddress ?? null, input.ip)
      ? 0
      : computeGeoVelocity(
          place(last?.geoLat),
          place(last?.geoLng),
          last?.createdAt ?? null,
          here?.lat ?? null,
          here?.lng ?? null
        ),
    isNewDevice: !past.some((p) => p.deviceHash === deviceHash),
    velocityAnomaly: counted.manyAddresses,
    recentFailedAttempts: counted.failures,
    daysSinceLastLogin: last
      ? Math.max(0, now.getTime() - last.createdAt.getTime()) / DAY_MS
      : null,
  });
}

/** Signals that compare with the past need one. */
function signalsOf(f: LoginFeatureVector, signIns: number): string[] {
  const present: [string, boolean][] = [
    ["new_device", signIns > 0 && f.is_new_device === 1],
    ["impossible_travel", isImpossibleTravel(f.geo_velocity_kmh)],
    ["unusual_hour", signIns >= ENOUGH_HISTORY && f.hour_frequency_score < 0.2],
    ["failed_attempts", f.recent_failed_attempts >= 3],
    ["many_addresses", f.velocity_anomaly === 1],
    ["long_inactive", (f.days_since_last_login ?? 0) > 30],
  ];
  return present.filter(([, is]) => is).map(([name]) => name);
}

/**
 * Whether a sign-in becomes part of the user's history. A risky one that
 * nobody confirmed doesn't: getting in once must not make a stranger's device
 * a known one.
 */
function teaches(outcome: RiskOutcome | null, score: number | null): boolean {
  if (outcome === "challenge_passed") return true;
  return outcome === "completed" && (score === null || score < RISKY_SCORE);
}

async function scoreOf(
  features: LoginFeatureVector,
  traceId: string | undefined
): Promise<Pick<RiskCheckResult, "score" | "status" | "modelVersion">> {
  let modelVersion: string | null = null;
  const score = await getRiskScore(
    features,
    true,
    traceId,
    (outcome) => {
      modelVersion = outcome.source === "model" ? outcome.modelVersion : null;
    },
    ENGINE_TIMEOUT_MS
  );
  // Without its model the engine answers with fixed rules, meant for
  // development; no version at all means that getRiskScore made the number up.
  const version = modelVersion as string | null;
  if (version === null || version.startsWith("placeholder")) {
    return { score: null, status: "engine_unavailable", modelVersion: null };
  }
  // As many digits as the database keeps, so a repeat gives the same answer.
  return {
    score: Math.round(score * 10_000) / 10_000,
    status: "scored",
    modelVersion: version,
  };
}

async function checksThisMonth(
  client: PoolClient,
  tenantId: string,
  now: Date
): Promise<number> {
  const [row] = await dbOf(client)
    .select({ count: tenantUsage.riskChecks })
    .from(tenantUsage)
    .where(
      and(
        eq(tenantUsage.tenantId, tenantId),
        eq(tenantUsage.month, usageMonth(now))
      )
    );
  return row?.count ?? 0;
}

/** The answer that a request with the same key already got. */
async function earlierAnswer(
  client: PoolClient,
  tenantId: string,
  idempotencyKey: string
): Promise<RiskCheckResult | null> {
  const [row] = await dbOf(client)
    .select()
    .from(riskChecks)
    .where(
      and(
        eq(riskChecks.tenantId, tenantId),
        eq(riskChecks.idempotencyKey, idempotencyKey)
      )
    )
    .limit(1);
  return row ? toResult(row) : null;
}

/**
 * Scores one sign-in whose password was right. Never call it inside
 * withTenant(): it waits for the engine, and a connection held meanwhile is
 * one that sign-ins have to do without.
 */
export async function checkSignIn(
  tenantId: string,
  input: RiskCheckInput,
  { idempotencyKey, traceId }: { idempotencyKey?: string; traceId?: string }
): Promise<RiskCheckResult> {
  const now = new Date();
  const deviceHash = sha256(`${tenantId}:${input.deviceId}`);

  const { earlier, past, used } = await withTenant(
    tenantId,
    async (client) => ({
      earlier: idempotencyKey
        ? await earlierAnswer(client, tenantId, idempotencyKey)
        : null,
      past: await historyOf(client, tenantId, input.userId),
      used: await checksThisMonth(client, tenantId, now),
    })
  );
  if (earlier) return earlier;
  if (used >= RISK_CHECKS_PER_MONTH) {
    return {
      id: null,
      score: null,
      status: "limit_reached",
      signals: [],
      history: historyLabel(past.length),
      missing: [],
      modelVersion: null,
    };
  }

  const user = redisUser(input.userId);
  // One phone changes its IPv6 address often, but stays in its network.
  const address = isPrivateIp(input.ip) ? null : subscriberOf(input.ip);
  const manyNow = await recordLoginAttempt(tenantId, user, address);
  const [manyBefore, failures] = await Promise.all([
    isVelocityAnomalyFlagged(tenantId, user),
    recentFailures(tenantId, input.userId),
  ]);

  const features = featuresOf(now, input, deviceHash, past, {
    manyAddresses: manyNow || manyBefore,
    failures,
  });
  const scored =
    past.length > 0
      ? await scoreOf(features, traceId)
      : { score: null, status: "no_history" as const, modelVersion: null };

  const outcome = input.completed ? "completed" : null;
  const learned = teaches(outcome, scored.score);

  const result = await withTenant(tenantId, async (client) => {
    const [row] = await dbOf(client)
      .insert(riskChecks)
      .values({
        tenantId,
        userId: input.userId,
        deviceHash,
        ipAddress: input.ip,
        userAgent: input.userAgent,
        geoLat: features.geo_lat?.toString() ?? null,
        geoLng: features.geo_lng?.toString() ?? null,
        ...scored,
        signals: signalsOf(features, past.length),
        missing: features.geo_lat === null ? ["location"] : [],
        history: historyLabel(past.length),
        features: {
          hour_frequency_score: features.hour_frequency_score,
          geo_velocity_kmh: features.geo_velocity_kmh,
          is_new_device: features.is_new_device,
          velocity_anomaly: features.velocity_anomaly,
          recent_failed_attempts: features.recent_failed_attempts,
          days_since_last_login: features.days_since_last_login,
        },
        outcome,
        outcomeAt: outcome ? now : null,
        learned,
        idempotencyKey,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning();
    // The same request, sent twice at once: the other one was first.
    if (!row) return (await earlierAnswer(client, tenantId, idempotencyKey!))!;
    // Last, because it makes the app's other checks wait for this one.
    await dbOf(client)
      .insert(tenantUsage)
      .values({ tenantId, month: usageMonth(now), riskChecks: 1 })
      .onConflictDoUpdate({
        target: [tenantUsage.tenantId, tenantUsage.month],
        set: {
          riskChecks: sql`${tenantUsage.riskChecks} + 1`,
          updatedAt: new Date(),
        },
      });
    return toResult(row);
  });

  if (learned) await clearVelocityFlag(tenantId, user);
  return result;
}

// ─── Outcomes ─────────────────────────────────────────────────────────────────

/** What may still follow an outcome. A takeover may follow any other. */
const CAN_BECOME: Record<RiskOutcome, RiskOutcome[]> = {
  completed: ["challenge_passed"],
  challenge_failed: ["challenge_passed"],
  challenge_passed: [],
  account_takeover: [],
};

export async function reportOutcome(
  tenantId: string,
  checkId: string,
  outcome: RiskOutcome
): Promise<void> {
  if (!isUuid(checkId)) throw new NotFoundError("Risk check");

  const learnedFrom = await withTenant(tenantId, async (client) => {
    const db = dbOf(client);
    const thisCheck = and(
      eq(riskChecks.tenantId, tenantId),
      eq(riskChecks.id, checkId)
    );
    const [check] = await db
      .select()
      .from(riskChecks)
      .where(thisCheck)
      .for("update");
    if (!check) throw new NotFoundError("Risk check");

    const before = check.outcome as RiskOutcome | null;
    if (before === outcome) return null;

    if (outcome === "account_takeover") {
      await db
        .update(riskChecks)
        .set({ outcome, outcomeAt: new Date() })
        .where(thisCheck);
      // The device is a stranger's, or the stranger has its ID.
      await db
        .update(riskChecks)
        .set({ learned: false })
        .where(
          and(
            eq(riskChecks.tenantId, tenantId),
            eq(riskChecks.userId, check.userId),
            eq(riskChecks.deviceHash, check.deviceHash)
          )
        );
      return null;
    }

    if (before !== null && !CAN_BECOME[before].includes(outcome)) {
      throw new ConflictError(
        `This check already has the outcome "${before}".`,
        "OUTCOME_ALREADY_SET"
      );
    }
    if (Date.now() - check.createdAt.getTime() > OUTCOME_WINDOW_MS) {
      throw new ConflictError(
        "Outcomes are accepted for 7 days after the check.",
        "OUTCOME_TOO_LATE"
      );
    }
    const learned = teaches(outcome, check.score);
    await db
      .update(riskChecks)
      .set({ outcome, outcomeAt: new Date(), learned })
      .where(thisCheck);
    return learned ? check.userId : null;
  });

  if (learnedFrom !== null) {
    await clearVelocityFlag(tenantId, redisUser(learnedFrom));
  }
}

// ─── Deletion ─────────────────────────────────────────────────────────────────

/** Deletes everything about one of the app's users. */
export async function deleteRiskUser(
  tenantId: string,
  userId: string
): Promise<void> {
  await withTenant(tenantId, (client) =>
    dbOf(client)
      .delete(riskChecks)
      .where(
        and(eq(riskChecks.tenantId, tenantId), eq(riskChecks.userId, userId))
      )
  );
  await redis.del(failuresKey(tenantId, userId));
  await clearVelocityFlag(tenantId, redisUser(userId));
}
