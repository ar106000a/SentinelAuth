/* eslint-disable no-console -- command-line script: output is the interface */
/**
 * Shows or changes a tenant's plan by hand.
 *
 *   pnpm --filter @sentinelauth/api plan show <admin email>
 *   pnpm --filter @sentinelauth/api plan pro <admin email>
 *   pnpm --filter @sentinelauth/api plan free <admin email>
 *   pnpm --filter @sentinelauth/api plan custom <admin email> <users> <emails>
 *     (the monthly limits agreed with that app)
 *   pnpm --filter @sentinelauth/api plan founding-on|founding-off <admin email>
 *
 * In production: docker compose … exec api node dist/scripts/plan.js show …
 * Pro or Custom set here stays until set back to free. A tenant with a running Paddle
 * subscription must cancel it first; this script never touches payments.
 */
import { eq } from "drizzle-orm";
import { adminDb, adminPool, pool } from "../db";
import { riskLogs, tenants, type NewTenant } from "../db/schema";
import {
  baseLimits,
  getUsage,
  isLivePaddleStatus,
} from "../services/billing.service";

const CHANGES: Record<string, Partial<NewTenant>> = {
  show: {},
  pro: { plan: "pro", planSource: "manual" },
  free: { plan: "free", planSource: null },
  custom: { plan: "custom", planSource: "manual" },
  "founding-on": { founding: true },
  "founding-off": { founding: false },
};

async function main() {
  const [action = "", email = "", users, emails] = process.argv.slice(2);
  let change = CHANGES[action];
  if (!change || !email) {
    throw new Error(`Usage: plan ${Object.keys(CHANGES).join("|")} <email>`);
  }
  if (action === "custom") {
    const [customActiveUsers, customEmails] = [Number(users), Number(emails)];
    if (![customActiveUsers, customEmails].every((v) => v > 0 && v % 1 === 0)) {
      throw new Error("Usage: plan custom <email> <users> <emails>");
    }
    change = { ...change, customActiveUsers, customEmails };
  }
  const [before] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.adminEmail, email));
  if (!before) throw new Error(`No tenant with admin email ${email}`);
  if (change.plan && isLivePaddleStatus(before.paddleStatus)) {
    throw new Error("This tenant has a running Paddle subscription.");
  }

  let tenant = before;
  if (action !== "show") {
    [tenant] = await adminDb
      .update(tenants)
      .set({ ...change, updatedAt: new Date() })
      .where(eq(tenants.id, before.id))
      .returning();
    if (tenant.plan !== before.plan) {
      await adminDb.insert(riskLogs).values({
        tenantId: tenant.id,
        userId: null,
        eventType: "plan_changed",
        mfaTriggered: false,
        features: { from: before.plan, to: tenant.plan },
      });
    }
  }
  const usage = await getUsage(tenant.id);
  console.log(`${tenant.name} (${tenant.adminEmail})`);
  const limits = baseLimits(tenant);
  console.log(
    `  plan      ${tenant.plan}: ${limits.activeUsers} users, ${limits.emails} emails a month`
  );
  if (tenant.extraEmailsCapUsd) {
    console.log(
      `  extra emails  up to $${tenant.extraEmailsCapUsd} a month, ${usage.extraEmails} used`
    );
  }
  console.log(`  founding  ${tenant.founding ? "yes" : "no"}`);
  console.log(
    `  limits    ${tenant.limitsStartAt?.toISOString() ?? "not set"}`
  );
  console.log(
    `  this month  ${usage.emails} emails, ${usage.activeUsers} active users`
  );
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
    await adminPool.end();
  });
