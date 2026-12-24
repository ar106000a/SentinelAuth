/**
 * data-retention.service.ts
 *
 * Deletes personal data once it is no longer needed, so the retention periods
 * in the privacy policy hold. Starts with the API and runs daily:
 *   - risk_logs (security log: IP, device, location) older than
 *     RISK_LOG_RETENTION_DAYS;
 *   - device_fingerprints not seen for RISK_LOG_RETENTION_DAYS;
 *   - end-user sessions a day past their last possible expiry;
 *   - dashboard sessions past expiry;
 *   - one-time codes a day past expiry;
 *   - changes to two-factor that were never finished.
 * Each table is purged in batches so a large backlog never holds long locks.
 */
import { adminPool } from "../db";
import { env } from "../config/env";

const BATCH_SIZE = 1000;
export const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000; // daily

/** WHERE clauses per table. $1 is the retention period in days. */
const PURGES = {
  risk_logs: `created_at < NOW() - ($1 || ' days')::interval`,
  device_fingerprints: `last_seen_at < NOW() - ($1 || ' days')::interval`,
  sessions: `COALESCE(refresh_absolute_expires_at, expires_at) < NOW() - INTERVAL '1 day'`,
  tenant_sessions: `expires_at < NOW()`,
  otp_tokens: `expires_at < NOW() - INTERVAL '1 day'`,
  mfa_enrollments: `expires_at < NOW()`,
} as const;

export type RetentionResult = Record<keyof typeof PURGES, number>;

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
    return result;
  } finally {
    client.release();
  }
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
