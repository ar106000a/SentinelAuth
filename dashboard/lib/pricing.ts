/**
 * Published prices and limits. Change them here, not in the pages.
 *
 * The API enforces the same limits from api/src/config/plans.ts once
 * BETA_ENDS_AT is set (a test compares the two). Prices are charged by Paddle:
 * change them there too.
 */
export const PRICING = {
  FREE_MONTHLY_USERS: 1_000,
  FREE_MONTHLY_EMAILS: 1_000,
  PRO_USD_PER_MONTH: 20,
  PRO_MONTHLY_USERS: 10_000,
  PRO_MONTHLY_EMAILS: 10_000,
  /** The first apps created during the beta get the founding discount. */
  FOUNDING_APPS: 50,
  FOUNDING_DISCOUNT_PERCENT: 50,
  FOUNDING_MONTHS: 12,
} as const;

export const FOUNDING_USD_PER_MONTH =
  PRICING.PRO_USD_PER_MONTH * (1 - PRICING.FOUNDING_DISCOUNT_PERCENT / 100);
