/**
 * billing-notices.service.ts
 *
 * Emails tenants about their plan. Does nothing while BETA_ENDS_AT is empty.
 * Every 15 minutes it:
 *   - tells each verified tenant when its limits start: BETA_ENDS_AT, but at
 *     least NOTICE_DAYS after the email. Sent again if the date moves later;
 *   - warns tenants at 80% and 100% of a limit, and of the amount they agreed
 *     to pay for extra emails, once each per month;
 *   - sends finished months' extra emails to Paddle to charge;
 *   - purges last months' lists of counted users.
 * A row is claimed before its email is sent, so several API processes never
 * send the same one twice; a failed send gives the claim back for next time.
 */
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { tenants, tenantUsage, usageActiveUsers } from "../db/schema";
import { env } from "../config/env";
import { NOTICE_DAYS } from "../config/plans";
import { toLimits, usageMonth, type PlanLimits } from "./billing.service";
import { sendBetaEndEmail, sendLimitWarningEmail } from "./email.service";
import { chargeExtraEmails } from "./extra-emails.service";

const DAY = 24 * 60 * 60 * 1000;
export const NOTICE_INTERVAL_MS = 15 * 60 * 1000;

export async function sendBetaEndNotices(now = new Date()): Promise<number> {
  const endsAt = env.BETA_ENDS_AT;
  if (!endsAt) return 0;
  const earliest = new Date(now.getTime() + NOTICE_DAYS * DAY);
  const start = endsAt > earliest ? endsAt : earliest;

  // Never told, or told an earlier date than the one now set. Claiming a
  // tenant sets a later date, so this no longer matches it.
  const notTold = or(
    isNull(tenants.limitsStartAt),
    lt(tenants.limitsStartAt, endsAt)
  );

  const due = await adminDb
    .select({
      id: tenants.id,
      name: tenants.name,
      adminEmail: tenants.adminEmail,
      previous: tenants.limitsStartAt,
    })
    .from(tenants)
    .where(
      and(eq(tenants.isVerified, true), isNull(tenants.closedAt), notTold)
    );

  let sent = 0;
  for (const t of due) {
    // Limits already running (the date was moved after the fact): the new
    // date applies through limitsStart(); it still deserves an email.
    const [claimed] = await adminDb
      .update(tenants)
      .set({ limitsStartAt: start })
      .where(and(eq(tenants.id, t.id), notTold))
      .returning({ id: tenants.id });
    if (!claimed) continue;
    try {
      await sendBetaEndEmail(t.adminEmail, t.name, start);
      sent++;
    } catch (err) {
      await adminDb
        .update(tenants)
        .set({ limitsStartAt: t.previous })
        .where(eq(tenants.id, t.id));
      logFailure("beta_end_email_failed", t.id, err);
    }
  }
  return sent;
}

const METERS = [
  {
    used: "emails",
    warned: "emailsWarned",
    label: "emails",
    limit: (l: PlanLimits) => l.emails,
  },
  {
    used: "activeUsers",
    warned: "usersWarned",
    label: "active users",
    limit: (l: PlanLimits) => l.activeUsers,
  },
  {
    used: "extraEmails",
    warned: "extraWarned",
    label: "extra emails",
    limit: (l: PlanLimits) => l.extraEmailsAllowed,
  },
] as const;

export async function sendLimitWarnings(): Promise<number> {
  if (!env.BETA_ENDS_AT) return 0;
  const month = usageMonth();
  const rows = await adminDb
    .select({ usage: tenantUsage, tenant: tenants })
    .from(tenantUsage)
    .innerJoin(tenants, eq(tenants.id, tenantUsage.tenantId))
    .where(eq(tenantUsage.month, month));

  let sent = 0;
  for (const row of rows) {
    const limits = toLimits(row.tenant);
    if (!limits.enforced) continue;
    for (const meter of METERS) {
      const limit = meter.limit(limits);
      if (limit === 0) continue; // extra emails are off
      const used = row.usage[meter.used];
      const level = used >= limit ? 100 : used >= limit * 0.8 ? 80 : 0;
      const previous = row.usage[meter.warned];
      if (level <= previous) continue;

      const thisRow = and(
        eq(tenantUsage.tenantId, row.usage.tenantId),
        eq(tenantUsage.month, month)
      );
      const [claimed] = await adminDb
        .update(tenantUsage)
        .set({ [meter.warned]: level })
        .where(and(thisRow, eq(tenantUsage[meter.warned], previous)))
        .returning({ id: tenantUsage.tenantId });
      if (!claimed) continue;
      try {
        await sendLimitWarningEmail(row.tenant.adminEmail, {
          appName: row.tenant.name,
          what: meter.label,
          used,
          limit,
          reached: level === 100,
          plan: limits.plan,
          extraEmailsOn: limits.extraEmailsAllowed > 0,
        });
        sent++;
      } catch (err) {
        await adminDb
          .update(tenantUsage)
          .set({ [meter.warned]: previous })
          .where(thisRow);
        logFailure("limit_warning_email_failed", row.usage.tenantId, err);
      }
    }
  }
  return sent;
}

async function purgeCountedUsers(): Promise<void> {
  await adminDb
    .delete(usageActiveUsers)
    .where(sql`${usageActiveUsers.month} < ${usageMonth()}`);
}

function logFailure(signal: string, tenantId: string, err: unknown): void {
  console.error(
    JSON.stringify({
      signal,
      tenantId,
      error: err instanceof Error ? err.message : String(err),
    })
  );
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

async function runBillingNotices(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await sendBetaEndNotices();
    await sendLimitWarnings();
    await chargeExtraEmails();
    await purgeCountedUsers();
  } catch (err) {
    console.error("[billing-notices] run failed:", err);
  } finally {
    running = false;
  }
}

export function startBillingNoticesJob(): void {
  if (timer) return;
  void runBillingNotices();
  timer = setInterval(() => void runBillingNotices(), NOTICE_INTERVAL_MS);
}
