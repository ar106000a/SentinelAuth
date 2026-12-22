/**
 * billing.service.ts
 *
 * Decides what a tenant's plan allows. BETA_ENDS_AT is the switch: while it
 * is empty nothing is limited. Once set, a tenant's limits start on that date
 * or on the date its beta-end email promised, whichever is later, and never
 * before that email was sent (billing-notices.service.ts).
 */
import { and, count, eq, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { tenants, tenantUsage, type PlanId, type Tenant } from "../db/schema";
import { env } from "../config/env";
import { EMAIL_CEILING_FACTOR, FOUNDING_APPS, PLANS } from "../config/plans";
import { ForbiddenError, NotFoundError } from "../utils/error";

/** UTC calendar month, e.g. "2027-03". */
export function usageMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

function nextMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** When this tenant's limits start; null while no date applies to it. */
export function limitsStart(
  tenant: Pick<Tenant, "limitsStartAt">
): Date | null {
  if (!env.BETA_ENDS_AT || !tenant.limitsStartAt) return null;
  return tenant.limitsStartAt > env.BETA_ENDS_AT
    ? tenant.limitsStartAt
    : env.BETA_ENDS_AT;
}

export function isEnforced(
  tenant: Pick<Tenant, "limitsStartAt">,
  now = new Date()
): boolean {
  const start = limitsStart(tenant);
  return start !== null && start <= now;
}

export function betaIsOver(now = new Date()): boolean {
  return env.BETA_ENDS_AT !== undefined && env.BETA_ENDS_AT <= now;
}

export interface PlanLimits {
  plan: PlanId;
  enforced: boolean;
  activeUsers: number;
  emails: number;
  /** Codes for existing users stop here. */
  emailCeiling: number;
}

export async function getPlanLimits(tenantId: string): Promise<PlanLimits> {
  const [tenant] = await adminDb
    .select({ plan: tenants.plan, limitsStartAt: tenants.limitsStartAt })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new NotFoundError("Tenant");
  return toLimits(tenant);
}

function toLimits(tenant: Pick<Tenant, "plan" | "limitsStartAt">): PlanLimits {
  const limits = PLANS[tenant.plan];
  return {
    plan: tenant.plan,
    enforced: isEnforced(tenant),
    ...limits,
    emailCeiling: limits.emails * EMAIL_CEILING_FACTOR,
  };
}

export async function getUsage(tenantId: string, month = usageMonth()) {
  const [row] = await adminDb
    .select({
      emails: tenantUsage.emails,
      activeUsers: tenantUsage.activeUsers,
    })
    .from(tenantUsage)
    .where(
      and(eq(tenantUsage.tenantId, tenantId), eq(tenantUsage.month, month))
    )
    .limit(1);
  return row ?? { emails: 0, activeUsers: 0 };
}

/** Throws unless the tenant may turn on a Pro feature. */
export function requirePro(
  tenant: Pick<Tenant, "plan" | "limitsStartAt">,
  feature: string
): void {
  if (tenant.plan === "pro" || !isEnforced(tenant)) return;
  throw new ForbiddenError(
    `${feature} needs the Pro plan. Upgrade on the Usage page.`,
    "PLAN_UPGRADE_REQUIRED"
  );
}

/**
 * Runs once, when a tenant verifies its email. During the beta the first
 * FOUNDING_APPS tenants become founding apps; after it, new tenants start
 * with limits on.
 */
export async function startTenantPlan(tenantId: string): Promise<void> {
  if (betaIsOver()) {
    await adminDb
      .update(tenants)
      .set({ limitsStartAt: new Date() })
      .where(eq(tenants.id, tenantId));
    return;
  }
  await adminDb.transaction(async (tx) => {
    // One at a time, so two sign-ups can't both take the last place.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('sentinelauth_founding'))`
    );
    const [{ taken }] = await tx
      .select({ taken: count() })
      .from(tenants)
      .where(eq(tenants.founding, true));
    if (Number(taken) >= FOUNDING_APPS) return;
    await tx
      .update(tenants)
      .set({ founding: true })
      .where(eq(tenants.id, tenantId));
  });
}

export function paddleConfigured(): boolean {
  return Boolean(env.PADDLE_API_KEY);
}

const LIVE_STATUSES = new Set(["active", "trialing", "past_due"]);

export function isLivePaddleStatus(status: string | null): boolean {
  return status !== null && LIVE_STATUSES.has(status);
}

/** What the browser needs to open Paddle. The client token is public. */
export function checkoutConfig(): {
  clientToken: string;
  environment: "sandbox" | "live";
} | null {
  if (!paddleConfigured()) return null;
  return {
    clientToken: env.PADDLE_CLIENT_TOKEN!,
    environment: env.PADDLE_API_KEY!.startsWith("pdl_sdbx_")
      ? "sandbox"
      : "live",
  };
}

export interface BillingOverview {
  plan: PlanId;
  /** beta: no date yet. notice: date known. live: limits apply. */
  phase: "beta" | "notice" | "live";
  limitsStartAt: string | null;
  usage: { emails: number; activeUsers: number; resetsAt: string };
  limits: { emails: number; activeUsers: number; emailCeiling: number };
  signupsPaused: boolean;
  /** The founding discount is still available to this app. */
  foundingOffer: boolean;
  subscription: {
    status: string;
    renewsAt: string | null;
    endsAt: string | null;
  } | null;
  /** Null when this deployment takes no online payments. */
  checkout: ReturnType<typeof checkoutConfig>;
}

export async function getBillingOverview(
  tenantId: string
): Promise<BillingOverview> {
  const [tenant] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new NotFoundError("Tenant");

  const now = new Date();
  const usage = await getUsage(tenantId);
  const limits = toLimits(tenant);
  const start = limitsStart(tenant);
  return {
    plan: tenant.plan,
    phase: limits.enforced ? "live" : start ? "notice" : "beta",
    limitsStartAt: start?.toISOString() ?? null,
    usage: { ...usage, resetsAt: nextMonthStart(now).toISOString() },
    limits: {
      emails: limits.emails,
      activeUsers: limits.activeUsers,
      emailCeiling: limits.emailCeiling,
    },
    signupsPaused:
      limits.enforced &&
      (usage.emails >= limits.emails ||
        usage.activeUsers >= limits.activeUsers),
    foundingOffer: tenant.founding && !tenant.foundingDiscountUsedAt,
    subscription: isLivePaddleStatus(tenant.paddleStatus)
      ? {
          status: tenant.paddleStatus!,
          renewsAt: tenant.planRenewsAt?.toISOString() ?? null,
          endsAt: tenant.planEndsAt?.toISOString() ?? null,
        }
      : null,
    checkout: checkoutConfig(),
  };
}
