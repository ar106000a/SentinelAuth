import type { PlanId } from "../db/schema";

/**
 * Plan limits per UTC calendar month. The pricing page publishes the same
 * numbers from dashboard/lib/pricing.ts; billing.test.ts checks they match.
 */
export const PLANS: Record<PlanId, { activeUsers: number; emails: number }> = {
  free: { activeUsers: 1_000, emails: 1_000 },
  pro: { activeUsers: 10_000, emails: 10_000 },
};

/** Codes for existing users keep going out up to this many times the limit. */
export const EMAIL_CEILING_FACTOR = 2;

/** The first apps of the beta get the founding discount. */
export const FOUNDING_APPS = 50;

/** The Terms promise at least this much notice before limits start. */
export const NOTICE_DAYS = 30;
