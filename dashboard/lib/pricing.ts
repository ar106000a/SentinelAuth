/**
 * Published prices and limits. Change them here, not in the pages.
 *
 * The API enforces the same limits from api/src/config/plans.ts once
 * BETA_ENDS_AT is set (a test compares the two). Prices are charged by Paddle:
 * change them there too.
 */
export const PRICING = {
  FREE_MONTHLY_USERS: 5_000,
  FREE_MONTHLY_EMAILS: 5_000,
  PRO_USD_PER_MONTH: 25,
  PRO_MONTHLY_USERS: 50_000,
  PRO_MONTHLY_EMAILS: 50_000,
  /** Pro apps can choose to pay for emails over the limit. Full thousands only. */
  EXTRA_EMAILS_USD_PER_THOUSAND: 0.5,
  /** The risk check API while it is in beta, on every plan. */
  RISK_CHECKS_PER_MONTH: 50_000,
  /** The first apps created during the beta get the founding discount. */
  FOUNDING_APPS: 50,
  FOUNDING_DISCOUNT_PERCENT: 50,
  FOUNDING_MONTHS: 12,
} as const;

export const FOUNDING_USD_PER_MONTH =
  PRICING.PRO_USD_PER_MONTH * (1 - PRICING.FOUNDING_DISCOUNT_PERCENT / 100);

/** How many times Free's limits Pro has. */
export const PRO_TIMES_FREE =
  PRICING.PRO_MONTHLY_USERS / PRICING.FREE_MONTHLY_USERS;

/** 25 → "$25", 12.5 → "$12.50". */
export const usd = (amount: number): string =>
  `$${Number.isInteger(amount) ? amount.toLocaleString("en-US") : amount.toFixed(2)}`;
