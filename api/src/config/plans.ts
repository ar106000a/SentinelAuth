import type { PlanId } from "../db/schema";

export interface Limits {
  activeUsers: number;
  emails: number;
}

/**
 * Plan limits per UTC calendar month. The pricing page publishes the same
 * numbers from dashboard/lib/pricing.ts; billing.test.ts checks they match.
 * Custom limits are agreed per app and stored on its tenant row.
 */
export const PLANS: Record<Exclude<PlanId, "custom">, Limits> = {
  free: { activeUsers: 5_000, emails: 5_000 },
  pro: { activeUsers: 50_000, emails: 50_000 },
};

/** Codes for existing users keep going out up to this many times the limit. */
export const EMAIL_CEILING_FACTOR = 2;

/**
 * Extra emails: Pro apps can choose to pay for emails over their limit, up to
 * a monthly amount they set. Only full thousands are charged. The price is
 * also set in Paddle (PADDLE_EXTRA_EMAILS_PRICE_ID).
 */
export const EXTRA_EMAILS = {
  USD_PER_THOUSAND: 0.5,
  MAX_CAP_USD: 500,
} as const;

/**
 * Risk checks (routes/risk.ts) an app gets per UTC calendar month while that
 * API is in beta, whatever its plan. The guide and the pricing page say the
 * same from dashboard/lib/pricing.ts; billing.test.ts checks they match.
 */
export const RISK_CHECKS_PER_MONTH = 50_000;

/** The first apps of the beta get the founding discount. */
export const FOUNDING_APPS = 50;

/** The Terms promise at least this much notice before limits start. */
export const NOTICE_DAYS = 30;
