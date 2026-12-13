import { and, eq, gte, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { riskLogs, tenants, users } from "../db/schema";
import {
  LOGIN_ATTEMPT_CONDITION,
  RISK_ASSESSMENT_CONDITION,
} from "./analytics.service";

/**
 * Everything the dashboard overview draws, for the last `days` days, in a
 * handful of grouped queries over risk_logs.
 */
export interface AnalyticsOverview {
  range: { days: number; from: string };
  riskThreshold: number;
  totals: {
    attempts: number;
    successfulLogins: number;
    failedLogins: number;
    mfaChallenges: number;
    mfaPassed: number;
    mfaFailed: number;
    logouts: number;
    newUsers: number;
    activeUsers: number;
    averageRisk: number | null;
    highRiskAttempts: number;
    fallbackScores: number;
    securityAlerts: number;
  };
  daily: { date: string; success: number; failed: number; mfa: number }[];
  /** Successful sign-ins by hour of day (UTC). */
  hourly: { hour: number; count: number }[];
  /** Scored attempts in ten 0.1-wide bands. */
  riskBands: { min: number; max: number; count: number }[];
  /** How often each risk signal was present in scored attempts. */
  signals: { key: string; label: string; count: number }[];
  failureReasons: { reason: string; count: number }[];
  mfaReasons: { reason: string; count: number }[];
  targetedAccounts: { email: string; failed: number }[];
}

const SECURITY_ALERT_EVENTS = [
  "impossible_travel_detected",
  "velocity_anomaly_detected",
  "credential_stuffing_detected",
  "refresh_token_reuse_detected",
];

const num = (path: string) =>
  sql.raw(`nullif(features->>'${path}', '')::numeric`);

export async function getAnalyticsOverview(
  tenantId: string,
  days: number
): Promise<AnalyticsOverview> {
  const from = new Date();
  from.setUTCHours(0, 0, 0, 0);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  const inRange = and(
    eq(riskLogs.tenantId, tenantId),
    gte(riskLogs.createdAt, from)
  );

  const [tenant] = await adminDb
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const riskThreshold = tenant?.settings?.riskThreshold ?? 0.7;

  const count = (cond: ReturnType<typeof sql>) =>
    sql<number>`count(*) filter (where ${cond})::int`;
  const ev = (type: string) => sql`${riskLogs.eventType} = ${type}`;

  const [totals] = await adminDb
    .select({
      attempts: count(LOGIN_ATTEMPT_CONDITION),
      successfulLogins: count(ev("login_success")),
      failedLogins: count(ev("login_failed")),
      mfaChallenges: count(ev("mfa_triggered")),
      mfaPassed: count(ev("mfa_success")),
      mfaFailed: count(ev("mfa_failed")),
      logouts: count(ev("logout")),
      newUsers: count(ev("user_registered")),
      activeUsers: sql<number>`count(distinct ${riskLogs.userId}) filter (where ${riskLogs.eventType} = 'login_success')::int`,
      averageRisk: sql<
        number | null
      >`avg(${riskLogs.riskScore}) filter (where ${RISK_ASSESSMENT_CONDITION})::float`,
      highRiskAttempts: count(
        sql`${RISK_ASSESSMENT_CONDITION} and ${riskLogs.riskScore} >= ${riskThreshold}`
      ),
      fallbackScores: count(
        sql`${RISK_ASSESSMENT_CONDITION} and ${riskLogs.features}->>'score_source' = 'fallback'`
      ),
      securityAlerts: count(
        sql`${riskLogs.eventType} in (${sql.join(
          SECURITY_ALERT_EVENTS.map((e) => sql`${e}`),
          sql`, `
        )})`
      ),
    })
    .from(riskLogs)
    .where(inRange);

  const day = sql`date_trunc('day', ${riskLogs.createdAt})`;
  const dailyRows = await adminDb
    .select({
      date: sql<string>`to_char(${day}, 'YYYY-MM-DD')`,
      success: count(ev("login_success")),
      failed: count(ev("login_failed")),
      mfa: count(ev("mfa_triggered")),
    })
    .from(riskLogs)
    .where(inRange)
    .groupBy(day)
    .orderBy(day);
  // Fill missing days so the chart has a continuous axis.
  const byDate = new Map(dailyRows.map((r) => [r.date, r]));
  const daily = Array.from({ length: days }, (_, i) => {
    const d = new Date(from.getTime() + i * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return byDate.get(d) ?? { date: d, success: 0, failed: 0, mfa: 0 };
  });

  const hourExpr = sql`extract(hour from ${riskLogs.createdAt})::int`;
  const hourRows = await adminDb
    .select({
      hour: sql<number>`${hourExpr}`,
      count: sql<number>`count(*)::int`,
    })
    .from(riskLogs)
    .where(and(inRange, ev("login_success")))
    .groupBy(hourExpr);
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: hourRows.find((r) => r.hour === hour)?.count ?? 0,
  }));

  const bandExpr = sql`least(floor(${riskLogs.riskScore} * 10), 9)::int`;
  const bandRows = await adminDb
    .select({
      band: sql<number>`${bandExpr}`,
      count: sql<number>`count(*)::int`,
    })
    .from(riskLogs)
    .where(
      and(
        inRange,
        RISK_ASSESSMENT_CONDITION,
        sql`${riskLogs.riskScore} is not null`
      )
    )
    .groupBy(bandExpr);
  const riskBands = Array.from({ length: 10 }, (_, i) => ({
    min: i / 10,
    max: (i + 1) / 10,
    count: bandRows.find((r) => r.band === i)?.count ?? 0,
  }));

  const [signalRow] = await adminDb
    .select({
      newDevice: count(sql`${num("is_new_device")} = 1`),
      unusualHour: count(sql`${num("hour_frequency_score")} < 0.2`),
      failedBefore: count(sql`${num("recent_failed_attempts")} > 0`),
      impossibleTravel: count(sql`${num("geo_velocity_kmh")} > 900`),
      velocity: count(sql`${num("velocity_anomaly")} = 1`),
      noFingerprint: count(
        sql`${riskLogs.features} ? 'fingerprint' and ${riskLogs.features}->'fingerprint' = 'null'::jsonb`
      ),
      dormant: count(sql`${num("days_since_last_login")} > 30`),
      firstLogin: count(
        sql`${riskLogs.features} ? 'days_since_last_login' and ${riskLogs.features}->'days_since_last_login' = 'null'::jsonb`
      ),
    })
    .from(riskLogs)
    .where(and(inRange, RISK_ASSESSMENT_CONDITION));
  const signalLabels: Record<keyof typeof signalRow, string> = {
    newDevice: "New device",
    unusualHour: "Unusual hour for the user",
    failedBefore: "Failed passwords just before",
    firstLogin: "First sign-in",
    dormant: "Dormant 30+ days",
    velocity: "Many IPs on the account",
    noFingerprint: "No device fingerprint",
    impossibleTravel: "Impossible travel",
  };
  const signals = (Object.keys(signalLabels) as (keyof typeof signalRow)[])
    .map((key) => ({ key, label: signalLabels[key], count: signalRow[key] }))
    .sort((a, b) => b.count - a.count);

  const grouped = async (type: string, key: string) =>
    adminDb
      .select({
        reason: sql<string>`coalesce(${riskLogs.features}->>${key}, 'not recorded')`,
        count: sql<number>`count(*)::int`,
      })
      .from(riskLogs)
      .where(and(inRange, ev(type)))
      .groupBy(sql`1`)
      .orderBy(sql`2 desc`);

  const failureReasons = await grouped("login_failed", "reason");
  const mfaReasons = await grouped("mfa_triggered", "mfa_reason");

  const targetedAccounts = await adminDb
    .select({ email: users.email, failed: sql<number>`count(*)::int` })
    .from(riskLogs)
    .innerJoin(users, eq(riskLogs.userId, users.id))
    .where(and(inRange, ev("login_failed")))
    .groupBy(users.email)
    .orderBy(sql`2 desc`)
    .limit(5);

  return {
    range: { days, from: from.toISOString() },
    riskThreshold,
    totals: {
      ...totals,
      averageRisk:
        totals.averageRisk === null ? null : Number(totals.averageRisk),
    },
    daily,
    hourly,
    riskBands,
    signals,
    failureReasons,
    mfaReasons,
    targetedAccounts,
  };
}
