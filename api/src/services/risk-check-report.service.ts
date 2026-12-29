/**
 * risk-check-report.service.ts
 *
 * The dashboard's Risk check page. It answers two questions: does the app send
 * us the right things, and what would asking for a code from a certain score
 * on have done? It gives counts, not rates: an app's first numbers are small.
 */
import { and, desc, eq, gte, ilike, isNull, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { z } from "zod";
import { RISK_CHECKS_PER_MONTH } from "../config/plans";
import * as schema from "../db/schema";
import { riskChecks, tenantUsage, type RiskCheck } from "../db/schema";
import { withTenant } from "../db/with-tenant";
import { escapeLike } from "../utils/sql";
import type { riskCheckListSchema } from "../validators/risk.validator";
import { usageMonth } from "./billing.service";

type Db = NodePgDatabase<typeof schema>;

export type RiskCheckWarning =
  /** Checks stay without an outcome, so nobody ever gets a history. */
  | "no_outcomes"
  /** Nearly every sign-in is from a new device: the app doesn't keep the ID. */
  | "devices_not_kept"
  /** One device ID for many users: it isn't random. */
  | "shared_device"
  /** Most addresses have no location, such as those of a private network. */
  | "no_location"
  /** Many users, one address: probably the app's own proxy. */
  | "same_address"
  /** Not one check came after a wrong password. */
  | "no_failures";

export interface RiskCheckReport {
  days: number;
  limit: number;
  usedThisMonth: number;
  totals: {
    checks: number;
    scored: number;
    noHistory: number;
    engineUnavailable: number;
    users: number;
    usersWithEnoughHistory: number;
    withOutcome: number;
    takeoversWithoutScore: number;
  };
  /** Scored checks by hundredths, lowest first; scores nobody got are left out. */
  scores: {
    percent: number;
    total: number;
    /** The user passed the app's own check. */
    confirmed: number;
    /** They failed it. */
    failed: number;
    takeovers: number;
  }[];
  warnings: RiskCheckWarning[];
}

/** Fewer checks than this say nothing about how the app is set up. */
const ENOUGH_TO_WARN = 20;
/** Wrong passwords are rare in a small app, so this one waits longer. */
const ENOUGH_FOR_FAILURES = 50;
const USERS_PER_DEVICE = 20;

const count = (condition: ReturnType<typeof sql>) =>
  sql<number>`count(*) filter (where ${condition})::int`;
const outcomeIs = (outcome: string) => sql`${riskChecks.outcome} = ${outcome}`;

export async function getRiskCheckReport(
  tenantId: string,
  days: number
): Promise<RiskCheckReport> {
  const inRange = and(
    eq(riskChecks.tenantId, tenantId),
    gte(riskChecks.createdAt, new Date(Date.now() - days * 86_400_000))
  );
  return withTenant(tenantId, async (client) => {
    const db: Db = drizzle(client, { schema });

    const [usage] = await db
      .select({ riskChecks: tenantUsage.riskChecks })
      .from(tenantUsage)
      .where(
        and(
          eq(tenantUsage.tenantId, tenantId),
          eq(tenantUsage.month, usageMonth())
        )
      );

    const hasScore = sql`${riskChecks.score} is not null`;
    const [all] = await db
      .select({
        checks: sql<number>`count(*)::int`,
        scored: count(hasScore),
        noHistory: count(sql`${riskChecks.status} = 'no_history'`),
        engineUnavailable: count(
          sql`${riskChecks.status} = 'engine_unavailable'`
        ),
        users: sql<number>`count(distinct ${riskChecks.userId})::int`,
        usersWithEnoughHistory: sql<number>`count(distinct ${riskChecks.userId}) filter (where ${riskChecks.history} = 'enough')::int`,
        withOutcome: count(sql`${riskChecks.outcome} is not null`),
        takeoversWithoutScore: count(
          sql`${outcomeIs("account_takeover")} and not ${hasScore}`
        ),
        withHistory: count(sql`${riskChecks.history} <> 'none'`),
        newDevices: count(sql`'new_device' = any(${riskChecks.signals})`),
        withoutLocation: count(sql`'location' = any(${riskChecks.missing})`),
        afterFailures: count(
          sql`(${riskChecks.features}->>'recent_failed_attempts')::int > 0`
        ),
      })
      .from(riskChecks)
      .where(inRange);

    const percent = sql<number>`floor(round(${riskChecks.score}::numeric * 100, 2))::int`;
    const scores = await db
      .select({
        percent,
        total: sql<number>`count(*)::int`,
        confirmed: count(outcomeIs("challenge_passed")),
        failed: count(outcomeIs("challenge_failed")),
        takeovers: count(outcomeIs("account_takeover")),
      })
      .from(riskChecks)
      .where(and(inRange, hasScore))
      .groupBy(sql`1`)
      .orderBy(sql`1`);

    const usersOf = sql<number>`count(distinct ${riskChecks.userId})::int`;
    const [device] = await db
      .select({ users: usersOf })
      .from(riskChecks)
      .where(inRange)
      .groupBy(riskChecks.deviceHash)
      .orderBy(desc(usersOf))
      .limit(1);
    const [address] = await db
      .select({ checks: sql<number>`count(*)::int`, users: usersOf })
      .from(riskChecks)
      .where(inRange)
      .groupBy(riskChecks.ipAddress)
      .orderBy(desc(sql`count(*)`))
      .limit(1);

    const {
      withHistory,
      newDevices,
      withoutLocation,
      afterFailures,
      ...totals
    } = all;
    const enough = all.checks >= ENOUGH_TO_WARN;
    const found: [RiskCheckWarning, boolean][] = [
      ["no_outcomes", enough && all.withOutcome < all.checks * 0.2],
      [
        "devices_not_kept",
        withHistory >= ENOUGH_TO_WARN && newDevices > withHistory * 0.8,
      ],
      ["shared_device", (device?.users ?? 0) > USERS_PER_DEVICE],
      ["no_location", enough && withoutLocation > all.checks * 0.5],
      [
        "same_address",
        enough && address.checks > all.checks * 0.5 && address.users > 5,
      ],
      ["no_failures", all.checks >= ENOUGH_FOR_FAILURES && afterFailures === 0],
    ];

    return {
      days,
      limit: RISK_CHECKS_PER_MONTH,
      usedThisMonth: usage?.riskChecks ?? 0,
      totals,
      scores,
      warnings: found.filter(([, is]) => is).map(([name]) => name),
    };
  });
}

export type RiskCheckEntry = Pick<
  RiskCheck,
  | "id"
  | "userId"
  | "score"
  | "status"
  | "signals"
  | "missing"
  | "history"
  | "outcome"
  | "ipAddress"
  | "userAgent"
  | "features"
  | "createdAt"
>;

export interface RiskCheckPage {
  entries: RiskCheckEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listRiskChecks(
  tenantId: string,
  filters: z.output<typeof riskCheckListSchema>
): Promise<RiskCheckPage> {
  const { user, minScore, outcome, page, limit } = filters;
  const where = and(
    eq(riskChecks.tenantId, tenantId),
    user ? ilike(riskChecks.userId, `${escapeLike(user)}%`) : undefined,
    minScore !== undefined ? gte(riskChecks.score, minScore) : undefined,
    outcome === "none"
      ? isNull(riskChecks.outcome)
      : outcome
        ? eq(riskChecks.outcome, outcome)
        : undefined
  );
  return withTenant(tenantId, async (client) => {
    const db: Db = drizzle(client, { schema });
    const entries = await db
      .select({
        id: riskChecks.id,
        userId: riskChecks.userId,
        score: riskChecks.score,
        status: riskChecks.status,
        signals: riskChecks.signals,
        missing: riskChecks.missing,
        history: riskChecks.history,
        outcome: riskChecks.outcome,
        ipAddress: riskChecks.ipAddress,
        userAgent: riskChecks.userAgent,
        features: riskChecks.features,
        createdAt: riskChecks.createdAt,
      })
      .from(riskChecks)
      .where(where)
      .orderBy(desc(riskChecks.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);
    const total = await db.$count(riskChecks, where);
    return {
      entries,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  });
}
