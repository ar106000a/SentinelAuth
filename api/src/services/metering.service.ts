/**
 * metering.service.ts
 *
 * Counts each tenant's emails and monthly active users, and applies the
 * limits once they are enforced:
 *   - at a limit, new sign-ups pause until next month or an upgrade;
 *   - existing users always sign in, and their codes keep going out up to
 *     twice the email limit.
 * Counting also runs during the beta, so the numbers are known before it ends.
 */
import { sql } from "drizzle-orm";
import { adminDb } from "../db";
import { AppError } from "../utils/error";
import { getPlanLimits, getUsage, usageMonth } from "./billing.service";

export class SignupsPausedError extends AppError {
  constructor() {
    super(
      "This app isn't accepting new sign-ups right now. Please try again later.",
      403,
      "SIGNUPS_PAUSED"
    );
  }
}

export class EmailLimitError extends AppError {
  constructor() {
    super(
      "This app can't send emails right now. Please contact its support.",
      503,
      "EMAIL_LIMIT_REACHED"
    );
  }
}

/** Throws when the tenant is over a limit and may not add users. */
export async function assertSignupsOpen(tenantId: string): Promise<void> {
  const limits = await getPlanLimits(tenantId);
  if (!limits.enforced) return;
  const usage = await getUsage(tenantId);
  if (
    usage.emails >= limits.emails ||
    usage.activeUsers >= limits.activeUsers
  ) {
    throw new SignupsPausedError();
  }
}

/**
 * Sends one email to a tenant's user and counts it. The count is taken
 * first, in one statement, so parallel requests can't pass the limit; it is
 * given back if sending fails.
 */
export async function sendCounted(
  tenantId: string,
  kind: "signup" | "existing",
  send: () => Promise<void>
): Promise<void> {
  const limits = await getPlanLimits(tenantId);
  const month = usageMonth();
  const cap = !limits.enforced
    ? null
    : kind === "signup"
      ? limits.emails
      : limits.emailCeiling;

  const { rowCount } = await adminDb.execute(sql`
    INSERT INTO tenant_usage AS u (tenant_id, month, emails)
    VALUES (${tenantId}, ${month}, 1)
    ON CONFLICT (tenant_id, month) DO UPDATE
      SET emails = u.emails + 1, updated_at = NOW()
      WHERE ${cap}::int IS NULL OR u.emails < ${cap}::int
  `);
  if (!rowCount) {
    throw kind === "signup" ? new SignupsPausedError() : new EmailLimitError();
  }

  try {
    await send();
  } catch (err) {
    await adminDb
      .execute(
        sql`UPDATE tenant_usage SET emails = GREATEST(emails - 1, 0)
            WHERE tenant_id = ${tenantId} AND month = ${month}`
      )
      .catch(() => {});
    throw err;
  }
}

/**
 * Counts a user who completed a sign-in, once per month. Never throws: a
 * missed count must not break a sign-in.
 */
export async function recordActiveUser(
  tenantId: string,
  userId: string
): Promise<void> {
  const month = usageMonth();
  try {
    await adminDb.execute(sql`
      WITH added AS (
        INSERT INTO usage_active_users (tenant_id, user_id, month)
        VALUES (${tenantId}, ${userId}, ${month})
        ON CONFLICT DO NOTHING
        RETURNING 1
      )
      INSERT INTO tenant_usage AS u (tenant_id, month, active_users)
      SELECT ${tenantId}::uuid, ${month}, 1 FROM added
      ON CONFLICT (tenant_id, month) DO UPDATE
        SET active_users = u.active_users + 1, updated_at = NOW()
    `);
  } catch (err) {
    console.error(
      JSON.stringify({
        signal: "active_user_count_failed",
        tenantId,
        error: err instanceof Error ? err.message : String(err),
      })
    );
  }
}
