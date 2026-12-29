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
import {
  riskLogs,
  tenants,
  tenantUsage,
  type PlanId,
  type Tenant,
} from "../db/schema";
import { env } from "../config/env";
import {
  EMAIL_CEILING_FACTOR,
  EXTRA_EMAILS,
  FOUNDING_APPS,
  PLANS,
  RISK_CHECKS_PER_MONTH,
  type Limits,
} from "../config/plans";
import { ConflictError, ForbiddenError, NotFoundError } from "../utils/error";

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
  /** How many emails over the limit the tenant agreed to pay for; 0 when off. */
  extraEmailsAllowed: number;
}

export async function getPlanLimits(tenantId: string): Promise<PlanLimits> {
  const [tenant] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new NotFoundError("Tenant");
  return toLimits(tenant);
}

type LimitFields = Pick<
  Tenant,
  | "plan"
  | "limitsStartAt"
  | "customActiveUsers"
  | "customEmails"
  | "extraEmailsCapUsd"
  | "paddleStatus"
  | "planEndsAt"
>;

export function baseLimits(
  tenant: Pick<Tenant, "plan" | "customActiveUsers" | "customEmails">
): Limits {
  if (tenant.plan !== "custom") return PLANS[tenant.plan];
  return {
    activeUsers: tenant.customActiveUsers ?? PLANS.pro.activeUsers,
    emails: tenant.customEmails ?? PLANS.pro.emails,
  };
}

/**
 * Extra emails go on the next Paddle bill, so they need a subscription that
 * will have one: paid up, and not due to be cancelled.
 */
export function canBuyExtraEmails(
  tenant: Pick<Tenant, "plan" | "paddleStatus" | "planEndsAt">
): boolean {
  return (
    tenant.plan === "pro" &&
    tenant.paddleStatus === "active" &&
    tenant.planEndsAt === null &&
    paddleConfigured()
  );
}

export function toLimits(tenant: LimitFields): PlanLimits {
  const limits = baseLimits(tenant);
  const enforced = isEnforced(tenant);
  return {
    plan: tenant.plan,
    enforced,
    ...limits,
    emailCeiling: limits.emails * EMAIL_CEILING_FACTOR,
    extraEmailsAllowed:
      enforced && tenant.extraEmailsCapUsd && canBuyExtraEmails(tenant)
        ? Math.round(
            (tenant.extraEmailsCapUsd / EXTRA_EMAILS.USD_PER_THOUSAND) * 1000
          )
        : 0,
  };
}

export async function getUsage(tenantId: string, month = usageMonth()) {
  const [row] = await adminDb
    .select({
      emails: tenantUsage.emails,
      activeUsers: tenantUsage.activeUsers,
      extraEmails: tenantUsage.extraEmails,
      riskChecks: tenantUsage.riskChecks,
    })
    .from(tenantUsage)
    .where(
      and(eq(tenantUsage.tenantId, tenantId), eq(tenantUsage.month, month))
    )
    .limit(1);
  return row ?? { emails: 0, activeUsers: 0, extraEmails: 0, riskChecks: 0 };
}

/** Whether new sign-ups are paused by a limit. */
export function signupsPaused(
  limits: PlanLimits,
  usage: { emails: number; activeUsers: number; extraEmails: number }
): boolean {
  return (
    limits.enforced &&
    (usage.activeUsers >= limits.activeUsers ||
      (usage.emails >= limits.emails &&
        usage.extraEmails >= limits.extraEmailsAllowed))
  );
}

/** What a number of extra emails costs: full thousands only. */
export function extraEmailsCostUsd(emails: number): number {
  return Math.floor(emails / 1000) * EXTRA_EMAILS.USD_PER_THOUSAND;
}

/** Turns extra emails on (a monthly maximum in dollars) or off (null). */
export async function setExtraEmailsCap(
  tenantId: string,
  capUsd: number | null
): Promise<void> {
  await adminDb.transaction(async (tx) => {
    const [tenant] = await tx
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");
    if (!tenant) throw new NotFoundError("Tenant");
    if (capUsd !== null && !canBuyExtraEmails(tenant)) {
      throw new ConflictError(
        "Extra emails need a running Pro subscription.",
        "EXTRA_EMAILS_UNAVAILABLE"
      );
    }
    if (tenant.extraEmailsCapUsd === capUsd) return;
    await tx
      .update(tenants)
      .set({ extraEmailsCapUsd: capUsd, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));
    // The record of what the tenant agreed to pay, and when.
    await tx.insert(riskLogs).values({
      tenantId,
      userId: null,
      eventType: "extra_emails_changed",
      mfaTriggered: false,
      features: {
        fromUsdPerMonth: tenant.extraEmailsCapUsd,
        toUsdPerMonth: capUsd,
        usdPerThousand: EXTRA_EMAILS.USD_PER_THOUSAND,
      },
    });
  });
}

/** Throws unless the tenant may turn on a Pro feature. */
export function requirePro(
  tenant: Pick<Tenant, "plan" | "limitsStartAt">,
  feature: string
): void {
  if (tenant.plan !== "free" || !isEnforced(tenant)) return;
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

/** Whether an app signing up now would still get the founding discount. */
export async function foundingPlacesOpen(): Promise<boolean> {
  if (betaIsOver()) return false;
  const [{ taken }] = await adminDb
    .select({ taken: count() })
    .from(tenants)
    .where(eq(tenants.founding, true));
  return Number(taken) < FOUNDING_APPS;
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

/** beta: no date yet. notice: date known. live: limits apply. */
export type PlanPhase = "beta" | "notice" | "live";

function phaseOf(tenant: Pick<Tenant, "limitsStartAt">): PlanPhase {
  if (isEnforced(tenant)) return "live";
  return limitsStart(tenant) ? "notice" : "beta";
}

/** The founding discount is still available to this app. */
const hasFoundingOffer = (
  tenant: Pick<Tenant, "founding" | "foundingDiscountUsedAt">
) => tenant.founding && !tenant.foundingDiscountUsedAt;

export interface PlanSummary {
  id: PlanId;
  phase: PlanPhase;
  foundingOffer: boolean;
}

/** What every dashboard page needs to know about the plan. */
export async function getPlanSummary(tenantId: string): Promise<PlanSummary> {
  const [tenant] = await adminDb
    .select({
      plan: tenants.plan,
      limitsStartAt: tenants.limitsStartAt,
      founding: tenants.founding,
      foundingDiscountUsedAt: tenants.foundingDiscountUsedAt,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new NotFoundError("Tenant");
  return {
    id: tenant.plan,
    phase: phaseOf(tenant),
    foundingOffer: hasFoundingOffer(tenant),
  };
}

export interface BillingOverview {
  plan: PlanId;
  phase: PlanPhase;
  limitsStartAt: string | null;
  usage: {
    emails: number;
    activeUsers: number;
    /** Emails over the limit that will be charged for. */
    extraEmails: number;
    riskChecks: number;
    resetsAt: string;
  };
  limits: {
    emails: number;
    activeUsers: number;
    emailCeiling: number;
    riskChecks: number;
  };
  signupsPaused: boolean;
  extraEmails: {
    /** This app can turn extra emails on now. */
    available: boolean;
    /** Agreed monthly maximum; null when off. */
    capUsd: number | null;
    usdPerThousand: number;
    maxCapUsd: number;
    /** This month so far. */
    costUsd: number;
  };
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
    phase: phaseOf(tenant),
    limitsStartAt: start?.toISOString() ?? null,
    usage: { ...usage, resetsAt: nextMonthStart(now).toISOString() },
    limits: {
      emails: limits.emails,
      activeUsers: limits.activeUsers,
      emailCeiling: limits.emailCeiling,
      riskChecks: RISK_CHECKS_PER_MONTH,
    },
    signupsPaused: signupsPaused(limits, usage),
    extraEmails: {
      available: limits.enforced && canBuyExtraEmails(tenant),
      capUsd: tenant.extraEmailsCapUsd,
      usdPerThousand: EXTRA_EMAILS.USD_PER_THOUSAND,
      maxCapUsd: EXTRA_EMAILS.MAX_CAP_USD,
      costUsd: extraEmailsCostUsd(usage.extraEmails),
    },
    foundingOffer: hasFoundingOffer(tenant),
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
