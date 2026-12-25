/**
 * Facts the legal pages state. Change them here, not in the pages.
 *
 * FILL IN before deploying: OPERATOR_NAME and CONTACT_EMAIL. The contact
 * address must actually receive mail: people use it for privacy requests.
 */
export const LEGAL = {
  /** The person or company legally responsible for the service. */
  OPERATOR_NAME: "Ali Raza",
  CONTACT_EMAIL: "support@sentinelauth.org",
  /** Country whose law governs the Terms and where disputes are heard. */
  JURISDICTION: "Pakistan",
  HOSTING_REGION: "Mumbai, India (AWS ap-south-1)",
  /** Same date on both pages: bump it whenever either changes. */
  LAST_UPDATED: "25 December 2026",
  /** Refund window for Pro payments (Refund Policy). */
  REFUND_DAYS: 14,
  /** Must match RISK_LOG_RETENTION_DAYS in the API (default 365). */
  SECURITY_LOG_RETENTION: "12 months",
  /** Must match ACCOUNT_DELETION_DAYS in the API. */
  ACCOUNT_DELETION_DAYS: 14,
} as const;
