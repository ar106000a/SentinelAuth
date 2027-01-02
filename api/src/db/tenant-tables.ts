/**
 * The tables that hold one tenant's data per row. Row-level security keeps
 * tenants apart in them, and they are all that the app's database user can
 * reach: a new table with a tenant's data belongs in this list.
 */
export const TENANT_TABLES = [
  "users",
  "user_identities",
  "sessions",
  "refresh_token_history",
  "otp_tokens",
  "risk_logs",
  "device_fingerprints",
  "tenant_usage",
  "usage_active_users",
  "recovery_codes",
  "mfa_enrollments",
  "risk_checks",
  "webhook_endpoints",
  "webhook_deliveries",
] as const;
