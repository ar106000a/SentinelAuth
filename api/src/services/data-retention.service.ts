/**
 * data-retention.service.ts
 *
 * Deletes personal data once it is no longer needed, so the retention periods
 * in the privacy policy hold. Starts with the API and runs daily:
 *   - risk_logs (security log: IP, device, location) older than
 *     RISK_LOG_RETENTION_DAYS;
 *   - risk_checks (the same for apps with their own login), likewise;
 *   - webhook_deliveries (what we sent to customers' servers) after 30 days;
 *   - device_fingerprints not seen for RISK_LOG_RETENTION_DAYS;
 *   - end-user sessions a day past their last possible expiry;
 *   - dashboard sessions past expiry;
 *   - one-time codes a day past expiry;
 *   - changes to two-factor that were never finished;
 *   - closed accounts of customers, and accounts whose email was never
 *     confirmed (customers' and users'), after ACCOUNT_DELETION_DAYS.
 * Each table is purged in batches so a large backlog never holds long locks.
 */
import { and, eq, inArray, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { adminDb, adminPool } from "../db";
import { tenants, users } from "../db/schema";
import { env } from "../config/env";
import { resetLoginLimits } from "../lib/account-limits";
import { ACCOUNT_DELETION_DAYS } from "./account-status";
import { forgetInLogs } from "./user-management.service";

const BATCH_SIZE = 1000;
export const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000; // daily

/** WHERE clauses per table. $1 is the retention period in days. */
const PURGES = {
  risk_logs: `created_at < NOW() - ($1 || ' days')::interval`,
  risk_checks: `created_at < NOW() - ($1 || ' days')::interval`,
  webhook_deliveries: `created_at < NOW() - INTERVAL '30 days'`,
  device_fingerprints: `last_seen_at < NOW() - ($1 || ' days')::interval`,
  // Over at whichever limit comes first. The privacy policy: within a day.
  sessions: `COALESCE(LEAST(refresh_idle_expires_at, refresh_absolute_expires_at), expires_at) < NOW() - INTERVAL '1 day'`,
  tenant_sessions: `expires_at < NOW()`,
  otp_tokens: `expires_at < NOW() - INTERVAL '1 day'`,
  mfa_enrollments: `expires_at < NOW()`,
} as const;

export type RetentionResult = Record<
  | keyof typeof PURGES
  | "closed_accounts"
  | "unverified_accounts"
  | "unverified_users",
  number
>;

const deletionDue = sql`NOW() - make_interval(days => ${ACCOUNT_DELETION_DAYS})`;

/** Deletes customers with everything that belongs to them, one at a time. */
async function deleteCustomers(due: SQL): Promise<number> {
  const found = await adminDb
    .select({ id: tenants.id, adminEmail: tenants.adminEmail })
    .from(tenants)
    .where(due);
  let deleted = 0;
  for (const { id, adminEmail } of found) {
    // Where they and their users signed in from is not in the database.
    const theirUsers = await adminDb
      .select({ email: users.email })
      .from(users)
      .where(eq(users.tenantId, id));
    // Checked again: the account may have been opened or confirmed just now.
    const [gone] = await adminDb
      .delete(tenants)
      .where(and(eq(tenants.id, id), due))
      .returning({ id: tenants.id });
    if (!gone) continue;
    deleted++;
    await resetLoginLimits({ to: "dashboard", email: adminEmail });
    for (const { email } of theirUsers) {
      await resetLoginLimits({ to: id, email });
    }
  }
  return deleted;
}

/** Someone who is signing up again right now has a code that still works. */
const customerNeverConfirmed = and(
  eq(tenants.isVerified, false),
  lt(tenants.createdAt, deletionDue),
  sql`NOT EXISTS (SELECT 1 FROM otp_tokens o WHERE o.tenant_id = "tenants"."id" AND o.expires_at > NOW())`
)!;
const userNeverConfirmed = and(
  eq(users.isVerified, false),
  lt(users.createdAt, deletionDue),
  sql`NOT EXISTS (SELECT 1 FROM otp_tokens o WHERE o.user_id = "users"."id" AND o.expires_at > NOW())`
)!;

async function deleteUnverifiedUsers(): Promise<number> {
  let total = 0;
  let batch = BATCH_SIZE;
  while (batch === BATCH_SIZE) {
    batch = await adminDb.transaction(async (tx) => {
      const found = await tx
        .select({ id: users.id })
        .from(users)
        .where(userNeverConfirmed)
        .limit(BATCH_SIZE)
        .for("update");
      const ids = found.map(({ id }) => id);
      if (ids.length === 0) return 0;
      await forgetInLogs(tx, ids);
      await tx.delete(users).where(inArray(users.id, ids));
      return ids.length;
    });
    total += batch;
  }
  return total;
}

export async function runDataRetention(): Promise<RetentionResult> {
  const days = String(env.RISK_LOG_RETENTION_DAYS);
  const client = await adminPool.connect();
  const result = {} as RetentionResult;
  try {
    for (const [table, where] of Object.entries(PURGES) as [
      keyof typeof PURGES,
      string,
    ][]) {
      const usesDays = where.includes("$1");
      let total = 0;
      let batch = BATCH_SIZE;
      while (batch === BATCH_SIZE) {
        const res = await client.query(
          `DELETE FROM ${table} WHERE id IN (
             SELECT id FROM ${table} WHERE ${where} LIMIT ${BATCH_SIZE}
           )`,
          usesDays ? [days] : []
        );
        batch = res.rowCount ?? 0;
        total += batch;
      }
      result[table] = total;
    }
  } finally {
    client.release();
  }
  result.closed_accounts = await deleteCustomers(
    and(isNotNull(tenants.closedAt), lt(tenants.closedAt, deletionDue))!
  );
  result.unverified_accounts = await deleteCustomers(customerNeverConfirmed);
  result.unverified_users = await deleteUnverifiedUsers();
  return result;
}

let retentionInterval: ReturnType<typeof setInterval> | null = null;

export function startRetentionJob(): void {
  if (retentionInterval) return;
  const run = (label: string) =>
    void runDataRetention()
      .then((r) => {
        const total = Object.values(r).reduce((a, b) => a + b, 0);
        if (total > 0) console.warn("[data-retention] purged", r);
      })
      .catch((err) => console.error(`[data-retention] ${label} failed:`, err));
  run("initial run");
  retentionInterval = setInterval(
    () => run("daily run"),
    RETENTION_INTERVAL_MS
  );
}

export function stopRetentionJob(): void {
  if (retentionInterval) {
    clearInterval(retentionInterval);
    retentionInterval = null;
  }
}
