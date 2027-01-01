import { API_URL } from "@/lib/env";

/**
 * Mirrors the error envelope's `code` field
 * (AppError hierarchy in API_IMPLEMENTATION_DETAILS.md §9) — narrow, not
 * exhaustive; add codes here as the dashboard needs to branch on them.
 */
export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "AUTHENTICATION_ERROR"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "DOMAIN_INVALID"
  | "DOMAIN_IN_USE"
  | "DOMAIN_NOT_ACTIVE"
  | "DOMAIN_CHANGED"
  | "PLAN_UPGRADE_REQUIRED"
  | "EMAIL_NOT_VERIFIED"
  | "BOT_CHECK_FAILED"
  | "ACCOUNT_FROZEN"
  | "MFA_CODE_USED"
  | "OWNER_NEEDS_TWO_FACTOR"
  | "PAYMENT_PROVIDER_ERROR";

export class ApiError extends Error {
  code: ApiErrorCode;
  status: number;

  constructor(message: string, code: ApiErrorCode, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

/** What to tell the person. */
export const errorText = (err: unknown): string =>
  err instanceof ApiError
    ? err.message
    : "Something went wrong. Check your connection and try again.";

interface SuccessEnvelope<T> {
  success: true;
  data: T;
  timestamp: string;
}

interface ErrorEnvelope {
  success: false;
  error: { message: string; code: ApiErrorCode };
  timestamp: string;
}

/**
 * Client-side fetch wrapper for the dashboard's own browser calls to
 * `/dashboard/*`. Always sends credentials so the `dashboard_session`
 * HttpOnly cookie goes along — this only works because the API's CORS
 * config explicitly allows `http://localhost:3001` with credentials.
 *
 * `redirectOnAuthError` is opt-in, not automatic, because AUTHENTICATION_ERROR
 * means two different things depending on the caller: for an authenticated
 * shell call (fetchTenantUsers, updateTenantSettings, etc.) it means the
 * session has expired and the only useful move is sending the browser to
 * /login. For dashboardLogin itself, the exact same code means "wrong
 * password" — auto-redirecting there would bounce someone back to the
 * page they're already on instead of showing them the inline error.
 */
export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  config: { redirectOnAuthError?: boolean } = {}
): Promise<T> {
  // console.log("apiFetch hitting:", `${API_URL}${path}`);
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  const body = (await res.json()) as SuccessEnvelope<T> | ErrorEnvelope;

  if (!body.success) {
    if (
      config.redirectOnAuthError &&
      body.error.code === "AUTHENTICATION_ERROR" &&
      typeof window !== "undefined"
    ) {
      window.location.href = "/login";
    }
    throw new ApiError(body.error.message, body.error.code, res.status);
  }

  return body.data;
}

export interface PlanSummary {
  id: "free" | "pro" | "custom";
  /** beta: no end date yet. notice: date known. live: limits apply. */
  phase: "beta" | "notice" | "live";
  foundingOffer: boolean;
}

export interface DashboardMe {
  tenantId: string;
  tenantName: string;
  settings: { riskThreshold: number; failOpen: boolean };
  plan: PlanSummary;
  /** Runs this SentinelAuth server: the menu shows the owner page. */
  isOwner: boolean;
}

export function renameApp(name: string) {
  return apiFetch<{ tenantId: string; tenantName: string }>(
    "/dashboard/me",
    { method: "PUT", body: JSON.stringify({ name }) },
    { redirectOnAuthError: true }
  );
}

/** Signed in: the session is in a cookie that scripts can't read. */
export interface DashboardLogin {
  mfaRequired: false;
  tenantId: string;
  tenantName: string;
  /** Only after signing in with a recovery code. */
  recoveryCodesLeft?: number;
}

/** With two-factor on, the password only gets a challenge for step two. */
export function dashboardLogin(adminEmail: string, password: string) {
  return apiFetch<
    DashboardLogin | { mfaRequired: true; sessionChallenge: string }
  >("/dashboard/login", {
    method: "POST",
    body: JSON.stringify({ adminEmail, password }),
  });
}

// ─── Two-factor ───────────────────────────────────────────────────────────────

const mfaPost = <T>(path: string, body: object, signedIn: boolean) =>
  apiFetch<T>(
    `/dashboard/mfa/${path}`,
    { method: "POST", body: JSON.stringify(body) },
    // A wrong password or code answers with the same error code as an expired
    // session, so these never send anyone to the login page.
    { redirectOnAuthError: signedIn }
  );

export interface TwoFactorStatus {
  mfaEnabled: boolean;
  recoveryCodesLeft: number;
}

/** A new authenticator, and what goes with the steps after it. */
export interface NewPhone {
  setupToken: string;
  secret: string;
  qrCodeDataUri: string;
}

/** Entered again before two-factor can be changed. */
export interface OwnerProof {
  password: string;
  /** From the authenticator app, when two-factor is on. */
  code?: string;
}

export const fetchTwoFactorStatus = () =>
  apiFetch<TwoFactorStatus>(
    "/dashboard/mfa/status",
    {},
    { redirectOnAuthError: true }
  );
export const startTwoFactor = (proof: OwnerProof) =>
  mfaPost<NewPhone>("setup", proof, false);
export const confirmTwoFactor = (setupToken: string, code: string) =>
  mfaPost<{ recoveryCodes: string[] }>("confirm", { setupToken, code }, false);
export const finishTwoFactor = (setupToken: string) =>
  mfaPost<unknown>("enable", { setupToken }, true);
export const startNewRecoveryCodes = (proof: OwnerProof) =>
  mfaPost<{ setupToken: string; recoveryCodes: string[] }>(
    "recovery-codes",
    proof,
    false
  );
export const turnOffTwoFactor = (proof: OwnerProof) =>
  mfaPost<unknown>("disable", proof, false);

export const changePassword = (proof: OwnerProof, newPassword: string) =>
  apiFetch<unknown>("/dashboard/change-password", {
    method: "POST",
    body: JSON.stringify({ ...proof, newPassword }),
  });

/** A dashboard sign-in of this customer. */
export interface DashboardSession {
  id: string;
  current: boolean;
  /** Such as "Chrome on macOS". */
  device: string;
  ipAddress: string | null;
  createdAt: string;
}

export const fetchSessions = async () =>
  (
    await apiFetch<{ sessions: DashboardSession[] }>(
      "/dashboard/sessions",
      {},
      { redirectOnAuthError: true }
    )
  ).sessions;
export const endSession = (sessionId: string) =>
  apiFetch<unknown>(
    "/dashboard/sessions/end",
    { method: "POST", body: JSON.stringify({ sessionId }) },
    { redirectOnAuthError: true }
  );
export const endOtherSessions = () =>
  apiFetch<{ ended: number }>(
    "/dashboard/sessions/end-others",
    { method: "POST" },
    { redirectOnAuthError: true }
  );

export const verifySecondStep = (
  sessionChallenge: string,
  answer: { code: string } | { recoveryCode: string }
) => mfaPost<DashboardLogin>("verify", { sessionChallenge, ...answer }, false);
export const startPhoneReplacement = (
  sessionChallenge: string,
  recoveryCode: string
) => mfaPost<NewPhone>("recover", { sessionChallenge, recoveryCode }, false);
export const confirmPhoneReplacement = (setupToken: string, code: string) =>
  mfaPost<{ recoveryCodes: string[] }>(
    "recover/confirm",
    { setupToken, code },
    false
  );
export const finishPhoneReplacement = (setupToken: string) =>
  mfaPost<DashboardLogin>("recover/finish", { setupToken }, false);

/** The button behind "This wasn't me" in our emails. */
export const openSecurityLink = (token: string) =>
  apiFetch<{ result: "frozen" | "cancelled"; kind: "user" | "customer" }>(
    "/dashboard/security-link",
    { method: "POST", body: JSON.stringify({ token }) }
  );

export function dashboardLogout() {
  return apiFetch<void>("/dashboard/logout", { method: "POST" });
}
/** Cloudflare Turnstile site key for our sign-up form; null: no bot check. */
export function fetchSignUpCheck() {
  return apiFetch<{ turnstileSiteKey: string | null }>(
    "/tenants/sign-up-check"
  );
}

/** For an unconfirmed account this sends a new code, without a bot check. */
export function registerTenant(
  name: string,
  adminEmail: string,
  password: string,
  botCheckToken?: string
) {
  return apiFetch<{ message: string }>("/tenants/register", {
    method: "POST",
    body: JSON.stringify({ name, adminEmail, password, botCheckToken }),
  });
}

export interface TenantVerifyResult {
  tenantId: string;
  publicKey: string;
  publishableKey: string;
  secretKey: string;
  message: string;
}

/**
 * Confirms the email. The password (and company name) sent with the code
 * become the account's, replacing any set by an earlier attempt.
 */
export function verifyTenantEmail(
  adminEmail: string,
  otp: string,
  typed: { password?: string; name?: string } = {}
) {
  return apiFetch<TenantVerifyResult>("/tenants/verify-email", {
    method: "POST",
    body: JSON.stringify({ adminEmail, otp, ...typed }),
  });
}
export function requestTenantPasswordReset(adminEmail: string) {
  return apiFetch<{ message: string }>("/tenants/forgot-password", {
    method: "POST",
    body: JSON.stringify({ adminEmail }),
  });
}
export function resetTenantPassword(
  adminEmail: string,
  otp: string,
  newPassword: string
) {
  return apiFetch<{ message: string }>("/tenants/reset-password", {
    method: "POST",
    body: JSON.stringify({ adminEmail, otp, newPassword }),
  });
}
/**
 * API_IMPLEMENTATION_DETAILS.md documents the request body and the merge
 * behavior but not the exact success response shape — typed `unknown` for
 * the same reason as dashboardLogin above, rather than guessed.
 */
export type TokenTransportChoice = "body" | "cookie";
export type DomainStatus =
  | "none"
  | "pending"
  | "verified"
  | "active"
  | "degraded";

export interface OriginWarning {
  origin: string;
  sameSite: boolean;
  message: string;
}

export interface TenantSettingsDetail {
  riskThreshold: number;
  failOpen: boolean;
  allowedOrigins: string[];
  /** Bundle ids and package names. */
  mobileApps: string[];
  tokenTransport: TokenTransportChoice;
  effectiveMode: TokenTransportChoice;
  customDomain: string | null;
  domainStatus: DomainStatus;
  transportVersion: number;
  originWarnings: OriginWarning[];
}

export interface DomainCheckResult {
  name: "cname" | "txt" | "probe";
  ok: boolean;
  message: string;
}

export interface DomainInstructions {
  cname: { host: string; value: string };
  txt: { host: string; value: string };
}

export interface DomainState {
  domain: string | null;
  status: DomainStatus;
  instructions: DomainInstructions | null;
  checks: DomainCheckResult[] | null;
  tokenTransport: TokenTransportChoice;
  effectiveMode: TokenTransportChoice;
  version: number;
}

export interface DomainSetResult {
  domain: string | null;
  status: DomainStatus;
  instructions: DomainInstructions | null;
  version: number;
}

export interface DomainVerifyResult {
  domain: string | null;
  status: DomainStatus;
  checks: DomainCheckResult[];
  version: number;
}

export function fetchTenantSettings() {
  return apiFetch<TenantSettingsDetail>(
    "/dashboard/settings",
    {},
    { redirectOnAuthError: true }
  );
}

export function updateTenantSettings(partial: {
  riskThreshold?: number;
  failOpen?: boolean;
  allowedOrigins?: string[];
  mobileApps?: string[];
  tokenTransport?: TokenTransportChoice;
}) {
  return apiFetch<unknown>("/dashboard/settings", {
    method: "PUT",
    body: JSON.stringify(partial),
  });
}

export function fetchDomainState(
  options: { redirectOnAuthError?: boolean } = { redirectOnAuthError: true }
) {
  return apiFetch<DomainState>("/dashboard/domain", {}, options);
}

export function setCustomDomain(domain: string) {
  return apiFetch<DomainSetResult>("/dashboard/domain", {
    method: "POST",
    body: JSON.stringify({ domain }),
  });
}

export function verifyCustomDomain() {
  return apiFetch<DomainVerifyResult>("/dashboard/domain/verify", {
    method: "POST",
  });
}

export function deleteCustomDomain() {
  return apiFetch<{ deleted: boolean; version: number }>("/dashboard/domain", {
    method: "DELETE",
  });
}
export interface TenantKeys {
  publishableKey: string;
  /** RSA public key (PEM) for verifying access tokens. */
  publicKey: string;
  /** The same key as a JWKS URL, for JWT libraries that fetch keys. */
  jwksUrl: string;
  previousPublishableKeyExpiresAt: string | null;
  previousSecretKeyExpiresAt: string | null;
  /** Until when secret keys still work from browsers; null when never. */
  legacyKeysUntil: string | null;
  legacyBrowserUseAt: string | null;
}

export function fetchTenantKeys() {
  return apiFetch<TenantKeys>("/dashboard/keys");
}

export function rollSecretKey() {
  return apiFetch<{ secretKey: string; previousKeyExpiresAt: string }>(
    "/dashboard/keys/secret/roll",
    { method: "POST" }
  );
}

/** Turns the key that a roll replaced off before its 24 hours are over. */
export function revokePreviousSecretKey() {
  return apiFetch<{ message: string }>(
    "/dashboard/keys/secret/revoke-previous",
    { method: "POST" }
  );
}

export function rollPublishableKey() {
  return apiFetch<{ publishableKey: string; previousKeyExpiresAt: string }>(
    "/dashboard/keys/publishable/roll",
    { method: "POST" }
  );
}

export function rotateSigningKey() {
  return apiFetch<{ publicKey: string; revokedSessions: number }>(
    "/dashboard/keys/signing/rotate",
    { method: "POST" }
  );
}
export interface TenantUser {
  id: string;
  email: string;
  isVerified: boolean;
  mfaEnabled: boolean;
  /** Someone reported a change that wasn't theirs: nobody can sign in. */
  frozen: boolean;
  /** You keep them out, until you unblock them. */
  blocked: boolean;
  lastLoginAt: string | null;
  lastLoginIp: string | null;
  createdAt: string;
}

export interface PaginatedUsers {
  entries: TenantUser[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * NOTE: API_IMPLEMENTATION_DETAILS.md documents the `users` table schema
 * and this endpoint's query params (search, page, limit) but not its
 * exact response envelope. TenantUser's fields are the schema fields
 * that are safe and relevant to show on a dashboard — deliberately
 * excludes passwordHash, mfaSecret, and the geo/hour-profile fields.
 * PaginatedUsers' shape follows this codebase's established pagination
 * convention seen elsewhere, not a confirmed contract. Verify field/key
 * names against a real response before relying on this.
 */
export function fetchTenantUsers(
  params: { search?: string; page?: number; limit?: number } = {}
) {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const qs = query.toString();
  return apiFetch<PaginatedUsers>(`/dashboard/users${qs ? `?${qs}` : ""}`);
}

export function deleteTenantUser(userId: string) {
  return apiFetch<unknown>(`/dashboard/users/${userId}`, { method: "DELETE" });
}

/** Blocking also signs them out everywhere. */
export function setUserBlocked(userId: string, blocked: boolean) {
  return apiFetch<{ blocked: boolean }>(
    `/dashboard/users/${userId}/${blocked ? "block" : "unblock"}`,
    { method: "POST" },
    { redirectOnAuthError: true }
  );
}

/** For a user who lost phone and recovery codes, or whose account is frozen. */
export function resetUserTwoFactor(userId: string, proof: OwnerProof) {
  return apiFetch<{ wasFrozen: boolean }>(
    `/dashboard/users/${userId}/reset-two-factor`,
    { method: "POST", body: JSON.stringify(proof) }
  );
}

export interface AuditLogEntry {
  id: string;
  eventType: string;
  riskScore: number | null;
  mfaTriggered: boolean;
  ipAddress: string | null;
  userAgent: string | null;
  fingerprint: string | null;
  geoLat: string | null;
  geoLng: string | null;
  features: Record<string, unknown> | null;
  userEmail: string | null;
  createdAt: string;
}

export interface AuditLogPage {
  entries: AuditLogEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AuditLogFilters {
  /** One or more event types; empty means all. */
  eventTypes?: string[];
  /** "YYYY-MM-DD", read as a local calendar day. */
  fromDate?: string;
  toDate?: string;
  user?: string;
  ip?: string;
  minRisk?: number;
  mfa?: boolean;
  page?: number;
  limit?: number;
}

/** Local midnight (or end of day) of a YYYY-MM-DD date, as an ISO instant. */
function dayBoundary(date: string, end: boolean): string {
  return new Date(
    `${date}T${end ? "23:59:59.999" : "00:00:00.000"}`
  ).toISOString();
}

function auditLogQuery(params: AuditLogFilters): string {
  const query = new URLSearchParams();
  if (params.eventTypes?.length)
    query.set("eventType", params.eventTypes.join(","));
  if (params.fromDate)
    query.set("fromDate", dayBoundary(params.fromDate, false));
  if (params.toDate) query.set("toDate", dayBoundary(params.toDate, true));
  if (params.user) query.set("user", params.user);
  if (params.ip) query.set("ip", params.ip);
  if (params.minRisk !== undefined)
    query.set("minRisk", String(params.minRisk));
  if (params.mfa !== undefined) query.set("mfa", String(params.mfa));
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const qs = query.toString();
  return qs ? `?${qs}` : "";
}

export function fetchAuditLogs(params: AuditLogFilters = {}) {
  return apiFetch<AuditLogPage>(
    `/dashboard/audit-logs${auditLogQuery(params)}`
  );
}

/** MAX_EXPORTED_ROWS in the API. */
export const MAX_EXPORTED_EVENTS = 50_000;

/** The events that match, as a CSV file. */
export async function exportAuditLogs(params: AuditLogFilters): Promise<Blob> {
  const res = await fetch(
    `${API_URL}/dashboard/audit-logs/export${auditLogQuery(params)}`,
    { credentials: "include" }
  );
  if (!res.ok) {
    const { error } = (await res.json()) as ErrorEnvelope;
    throw new ApiError(error.message, error.code, res.status);
  }
  return res.blob();
}

export function fetchAuditEventTypes() {
  return apiFetch<{ types: { eventType: string; count: number }[] }>(
    "/dashboard/audit-logs/event-types"
  );
}

export type RiskCheckOutcome =
  | "completed"
  | "challenge_passed"
  | "challenge_failed"
  | "account_takeover";

export type RiskCheckWarning =
  | "no_outcomes"
  | "devices_not_kept"
  | "shared_device"
  | "no_location"
  | "same_address"
  | "no_failures";

/** Checks of apps that keep their own login (api/src/routes/risk.ts). */
export interface RiskCheckReport {
  days: number;
  limit: number;
  usedThisMonth: number;
  totals: {
    checks: number;
    scored: number;
    noHistory: number;
    engineUnavailable: number;
    users: number;
    usersWithEnoughHistory: number;
    withOutcome: number;
    takeoversWithoutScore: number;
  };
  /** By hundredths, lowest first; scores nobody got are left out. */
  scores: {
    percent: number;
    total: number;
    confirmed: number;
    failed: number;
    takeovers: number;
  }[];
  warnings: RiskCheckWarning[];
}

export interface RiskCheckEntry {
  id: string;
  userId: string;
  score: number | null;
  status: string;
  signals: string[];
  outcome: RiskCheckOutcome | null;
  ipAddress: string;
  createdAt: string;
}

export interface RiskCheckPage {
  entries: RiskCheckEntry[];
  total: number;
  page: number;
  totalPages: number;
}

export const fetchRiskCheckReport = () =>
  apiFetch<RiskCheckReport>(
    "/dashboard/risk-check?days=30",
    {},
    { redirectOnAuthError: true }
  );

export function fetchRiskChecks(filters: Record<string, string>, page: number) {
  const query = new URLSearchParams({ page: String(page) });
  for (const [name, value] of Object.entries(filters)) {
    if (value) query.set(name, value);
  }
  return apiFetch<RiskCheckPage>(`/dashboard/risk-check/checks?${query}`);
}

export const reportTakeover = (checkId: string) =>
  apiFetch<unknown>(`/dashboard/risk-check/checks/${checkId}/takeover`, {
    method: "POST",
  });

export const deleteRiskUser = (userId: string) =>
  apiFetch<unknown>("/dashboard/risk-check/users/delete", {
    method: "POST",
    body: JSON.stringify({ userId }),
  });

export interface AnalyticsOverview {
  range: { days: number; from: string };
  riskThreshold: number;
  totals: {
    attempts: number;
    successfulLogins: number;
    failedLogins: number;
    mfaChallenges: number;
    mfaPassed: number;
    mfaFailed: number;
    logouts: number;
    newUsers: number;
    activeUsers: number;
    averageRisk: number | null;
    highRiskAttempts: number;
    fallbackScores: number;
    securityAlerts: number;
  };
  daily: { date: string; success: number; failed: number; mfa: number }[];
  hourly: { hour: number; count: number }[];
  riskBands: { min: number; max: number; count: number }[];
  signals: { key: string; label: string; count: number }[];
  failureReasons: { reason: string; count: number }[];
  mfaReasons: { reason: string; count: number }[];
  targetedAccounts: { email: string; failed: number }[];
}

export function fetchAnalyticsOverview(days: number) {
  return apiFetch<AnalyticsOverview>(
    `/dashboard/analytics/overview?days=${days}`
  );
}

export interface LoginVolumeBucket {
  date: string;
  count: number;
}
export interface LoginVolumeResponse {
  buckets: LoginVolumeBucket[];
}

export interface MfaRateResponse {
  totalLogins: number;
  mfaTriggeredCount: number;
  rate: number;
}

export interface RiskDistributionBucket {
  min: number;
  max: number;
  count: number;
}
export interface RiskDistributionResponse {
  buckets: RiskDistributionBucket[];
}

/**
 * PROPOSED ENDPOINTS — agreed with the API owner but NOT YET IMPLEMENTED
 * server-side (Week D Day 1's explicitly flagged backend gap). Calling
 * these today will 404 until the api package ships them; the frontend is
 * written against this agreed contract now so no further wiring is
 * needed once they exist. Contract, as agreed:
 * - login-volume counts EVERY login attempt that reaches risk_logs
 *   (failed-password attempts are logged too), not just fully
 *   successful logins.
 * - mfa-rate counts mfaTriggered (the risk engine's decision to
 *   challenge), not successful MFA completion — a distinct, harder
 *   metric that would need its own endpoint if ever wanted.
 * - risk-distribution buckets the [0,1] score range in fixed 0.2-wide
 *   bins: [0–0.2, 0.2–0.4, 0.4–0.6, 0.6–0.8, 0.8–1.0].
 */
export function fetchLoginVolume(
  params: { fromDate?: string; toDate?: string; granularity?: "day" } = {}
) {
  const query = new URLSearchParams();
  if (params.fromDate) query.set("fromDate", params.fromDate);
  if (params.toDate) query.set("toDate", params.toDate);
  query.set("granularity", params.granularity ?? "day");
  return apiFetch<LoginVolumeResponse>(
    `/dashboard/analytics/login-volume?${query.toString()}`
  );
}

export function fetchMfaRate(
  params: { fromDate?: string; toDate?: string } = {}
) {
  const query = new URLSearchParams();
  if (params.fromDate) query.set("fromDate", params.fromDate);
  if (params.toDate) query.set("toDate", params.toDate);
  const qs = query.toString();
  return apiFetch<MfaRateResponse>(
    `/dashboard/analytics/mfa-rate${qs ? `?${qs}` : ""}`
  );
}

export function fetchRiskDistribution(
  params: { fromDate?: string; toDate?: string } = {}
) {
  const query = new URLSearchParams();
  if (params.fromDate) query.set("fromDate", params.fromDate);
  if (params.toDate) query.set("toDate", params.toDate);
  const qs = query.toString();
  return apiFetch<RiskDistributionResponse>(
    `/dashboard/analytics/risk-distribution${qs ? `?${qs}` : ""}`
  );
}

export interface GoogleSignInSettings {
  enabled: boolean;
  /** The tenant's own Google client id; null when using the shared client. */
  clientId: string | null;
  hasClientSecret: boolean;
  /** Whether this deployment offers SentinelAuth's shared Google client. */
  sharedClientAvailable: boolean;
  /** Must be an authorized redirect URI in the Google client. */
  redirectUri: string;
}

export interface GoogleSignInUpdate {
  enabled?: boolean;
  clientId?: string | null;
  clientSecret?: string;
}

export function fetchGoogleSignIn() {
  return apiFetch<GoogleSignInSettings>("/dashboard/google-signin");
}

export function updateGoogleSignIn(update: GoogleSignInUpdate) {
  return apiFetch<GoogleSignInSettings>("/dashboard/google-signin", {
    method: "PUT",
    body: JSON.stringify(update),
  });
}

export interface CheckoutConfig {
  clientToken: string;
  environment: "sandbox" | "live";
}

export interface BillingOverview {
  plan: PlanSummary["id"];
  phase: PlanSummary["phase"];
  limitsStartAt: string | null;
  usage: {
    emails: number;
    activeUsers: number;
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
  checkout: CheckoutConfig | null;
}

export function fetchBilling() {
  return apiFetch<BillingOverview>(
    "/dashboard/billing",
    {},
    { redirectOnAuthError: true }
  );
}

export function createCheckout() {
  return apiFetch<{ transactionId: string }>("/dashboard/billing/checkout", {
    method: "POST",
  });
}

/** A monthly maximum in whole dollars, or null to turn extra emails off. */
export function setExtraEmailsCap(capUsd: number | null) {
  return apiFetch<BillingOverview>("/dashboard/billing/extra-emails", {
    method: "PUT",
    body: JSON.stringify({ capUsd }),
  });
}

export function createPortalLink() {
  return apiFetch<{ url: string }>("/dashboard/billing/portal", {
    method: "POST",
  });
}

// ── Bot check on sign-ups ────────────────────────────────────────────────────

export interface BotCheckSettings {
  enabled: boolean;
  siteKey: string | null;
  hasSecretKey: boolean;
  /**
   * What the app's visitors used in the last 30 days, the latest first. A null
   * version is older than 0.4.0, or not our SDK.
   */
  sdkVersions: { version: string | null; lastSeenAt: string }[];
  /** When an SDK that can't answer the check was last used, if it matters. */
  oldSdkSeenAt: string | null;
}

export interface BotCheckUpdate {
  enabled?: boolean;
  /** null removes both keys and turns the check off. */
  siteKey?: string | null;
  secretKey?: string;
}

export function fetchBotCheck() {
  return apiFetch<BotCheckSettings>("/dashboard/bot-check");
}

export function updateBotCheck(update: BotCheckUpdate) {
  return apiFetch<BotCheckSettings>("/dashboard/bot-check", {
    method: "PUT",
    body: JSON.stringify(update),
  });
}

// ─── Owner page ───────────────────────────────────────────────────────────────

export interface OwnerOverview {
  customers: number;
  newCustomers: number;
  users: number;
  visits: {
    /** The last 30 days, oldest first. Days are UTC. */
    days: { day: string; views: number; visitors: number }[];
    pages: { page: string; views: number }[];
  };
}

export type AccountState = "active" | "unverified" | "suspended" | "closed";

export interface CustomerAccount {
  id: string;
  name: string;
  adminEmail: string;
  isVerified: boolean;
  mfaEnabled: boolean;
  plan: PlanSummary["id"];
  paysWithPaddle: boolean;
  userCount: number;
  lastSignInAt: string | null;
  createdAt: string;
  suspendedAt: string | null;
  closedAt: string | null;
  deletesAt: string | null;
  isOwner: boolean;
}

export interface PaginatedAccounts {
  entries: CustomerAccount[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export type AccountChange = "suspend" | "resume" | "close" | "reopen";

export const fetchOwnerOverview = () =>
  apiFetch<OwnerOverview>(
    "/dashboard/owner/overview",
    {},
    { redirectOnAuthError: true }
  );

export function fetchAccounts(params: {
  search: string;
  status: AccountState | "";
  page: number;
}) {
  const query = new URLSearchParams({ page: String(params.page) });
  if (params.search) query.set("search", params.search);
  if (params.status) query.set("status", params.status);
  return apiFetch<PaginatedAccounts>(
    `/dashboard/owner/accounts?${query}`,
    {},
    { redirectOnAuthError: true }
  );
}

// A wrong code answers like an expired session, so no redirect here.
const ownerPost = <T>(id: string, action: string, code: string) =>
  apiFetch<T>(`/dashboard/owner/accounts/${id}/${action}`, {
    method: "POST",
    body: JSON.stringify({ code }),
  });

export const changeAccount = (
  id: string,
  change: AccountChange,
  code: string
) => ownerPost<{ deletesAt: string | null }>(id, change, code);

export const exportAccountUsers = (id: string, code: string) =>
  ownerPost<{ app: string; exportedAt: string; users: unknown[] }>(
    id,
    "export",
    code
  );

// ─── Webhooks ───────────────────────────────────────────────────────────────

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
  /** When we turned it off, because nothing got through any more. */
  turnedOffAt: string | null;
  createdAt: string;
}

export interface WebhookDelivery {
  id: string;
  eventType: string;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  /** Only while it is pending. */
  nextAttemptAt: string | null;
  responseStatus: number | null;
  error: string | null;
  body: string;
  createdAt: string;
  deliveredAt: string | null;
}

const webhookFetch = <T>(path: string, method = "GET", body?: object) =>
  apiFetch<T>(
    `/dashboard/webhooks${path}`,
    { method, ...(body && { body: JSON.stringify(body) }) },
    { redirectOnAuthError: true }
  );

export const fetchWebhooks = () =>
  webhookFetch<{ endpoints: Webhook[]; eventTypes: string[] }>("");
export const addWebhook = (webhook: Pick<Webhook, "url" | "events">) =>
  webhookFetch<{ endpoint: Webhook; secret: string }>("", "POST", webhook);
export const changeWebhook = (
  id: string,
  change: Partial<Pick<Webhook, "url" | "events" | "enabled">>
) => webhookFetch<{ endpoint: Webhook }>(`/${id}`, "PUT", change);
export const deleteWebhook = (id: string) =>
  webhookFetch<unknown>(`/${id}`, "DELETE");
export const testWebhook = (id: string) =>
  webhookFetch<{ delivery: WebhookDelivery }>(`/${id}/test`, "POST");
export const fetchDeliveries = (id: string) =>
  webhookFetch<{ deliveries: WebhookDelivery[] }>(`/${id}/deliveries`);
export const resendDelivery = (id: string) =>
  webhookFetch<{ delivery: WebhookDelivery }>(
    `/deliveries/${id}/resend`,
    "POST"
  );
