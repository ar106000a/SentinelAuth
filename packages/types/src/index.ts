// Shared response shapes — SDK and Dashboard consume these
export {
  clearFlowTraceEvents,
  getFlowTraceEvents,
  printFlowTraceSummary,
  setFlowTraceLogging,
  traceFlowEvent,
} from "./flow-trace.js";
export type {
  FlowTraceEvent,
  FlowTraceInput,
  TraceDirection,
  TraceWorkspace,
} from "./flow-trace.js";

export interface AuthResponse {
  accessToken: string;
  mfaRequired: boolean;
  riskScore?: number;
}

export interface TenantRegistrationResponse {
  tenantId: string;
  publicKey: string;
  /** Browser key (pk_…); safe to put in front-end code. */
  publishableKey: string;
  /** Server key (sk_…); shown once, never in browser code. */
  secretKey: string;
  message: string;
}

export interface VerifyEmailResponse {
  tenantId: string;
  publicKey: string;
  publishableKey: string;
  secretKey: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    message: string;
    code: string;
  };
  timestamp: string;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  timestamp: string;
}
export interface UserRegistrationResponse {
  message: string;
}

export interface UserVerifyEmailResponse {
  message: string;
}
export type TransportMode = "body" | "cookie";
export type TransportCarrier = "body" | "cookie" | "both";
export type TransportMigration = "none" | "pending" | "successful" | "failed";
export type TransportConfirmFailureReason =
  | "no_token"
  | "invalid_token"
  | "not_current"
  | "host_mismatch";

export interface TransportWire {
  mode: TransportMode;
  carrier: TransportCarrier;
  hostUrl: string | null;
  version: number;
  migration: TransportMigration;
}

export interface TransportConfirmResponse {
  transport: TransportWire;
  reason?: TransportConfirmFailureReason;
}

export interface CookieClearResponse {
  cleared: boolean;
}

// When MFA is not required — all token fields present
export interface LoginSuccessResponse {
  accessToken: string;
  refreshToken?: string;
  mfaRequired: false;
  userId: string;
  transport?: TransportWire;
}

// When MFA is required — challenge fields present, no tokens
export interface LoginMfaResponse {
  mfaRequired: true;
  sessionChallenge: string;
  /** "totp": code from the user's authenticator app. "email": a one-time code was emailed. */
  mfaMethod?: "totp" | "email";
  userId: string;
  transport?: TransportWire;
}

// Union — what the login endpoint actually returns
export type LoginResponse = LoginSuccessResponse | LoginMfaResponse;

export interface MfaVerifyResponse {
  accessToken: string;
  refreshToken?: string;
  userId: string;
  transport?: TransportWire;
  /** Only after signing in with a recovery code or replacing the phone. */
  recoveryCodesLeft?: number;
}

/** Shown once: 10 codes, each signs its owner in once without their phone. */
export interface RecoveryCodesResponse {
  recoveryCodes: string[];
}

/** One of the signed-in user's open sessions. */
export interface SessionInfo {
  id: string;
  /** The session that asks. */
  current: boolean;
  /** For people to recognise it by, such as "Chrome on macOS". */
  device: string;
  /** Where it signed in from. */
  ipAddress: string | null;
  createdAt: string;
  /** When its tokens were last renewed. */
  lastUsedAt: string;
}

export interface RefreshResponse {
  accessToken: string;
  refreshToken?: string;
  transport?: TransportWire;
}
/** With two-factor on, /dashboard/login answers with a challenge instead. */
export interface TenantLoginResponse {
  mfaRequired: false;
  tenantId: string;
  tenantName: string;
  message: string;
}

export interface DashboardMeResponse {
  tenantId: string;
  tenantName: string;
  settings: {
    riskThreshold: number;
    failOpen: boolean;
  };
  plan: {
    id: "free" | "pro" | "custom";
    phase: "beta" | "notice" | "live";
    foundingOffer: boolean;
  };
}
export interface TenantSettings {
  riskThreshold: number;
  failOpen: boolean;
}
/** GET /dashboard/keys. Everything here is public; the secret never is. */
export interface TenantKeysResponse {
  publishableKey: string;
  /** RSA public key (PEM) for verifying access tokens on your backend. */
  publicKey: string;
  /** The same key as a JWKS URL, for JWT libraries that fetch keys. */
  jwksUrl: string;
  previousPublishableKeyExpiresAt: string | null;
  previousSecretKeyExpiresAt: string | null;
  /** Until when a secret key still works from browsers; null when it never does. */
  legacyKeysUntil: string | null;
  /** Last time a secret key was sent from a browser, if ever. */
  legacyBrowserUseAt: string | null;
}

export interface SecretKeyRollResponse {
  secretKey: string;
  previousKeyExpiresAt: string;
}

export interface PublishableKeyRollResponse {
  publishableKey: string;
  previousKeyExpiresAt: string;
}

export interface SigningKeyRotationResponse {
  publicKey: string;
  revokedSessions: number;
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
  features: Record<string, number> | null;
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
export interface UserListEntry {
  id: string;
  email: string;
  isVerified: boolean;
  mfaEnabled: boolean;
  /** Someone reported a change that wasn't theirs: nobody can sign in. */
  frozen: boolean;
  lastLoginAt: string | null;
  lastLoginIp: string | null;
  createdAt: string;
}

export interface UserListPage {
  entries: UserListEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface GdprDeleteResult {
  userId: string;
  message: string;
}
export interface ForgotPasswordResponse {
  message: string;
}

export interface ResetPasswordResponse {
  message: string;
}

export interface MfaStatusResponse {
  mfaEnabled: boolean;
  /** False for accounts created through Google sign-in (no password yet). */
  hasPassword: boolean;
  /** Unused recovery codes. Absent: an API from before they existed. */
  recoveryCodesLeft?: number;
}

export interface MfaSetupResponse {
  /** Goes with the next two steps, confirm and enable. */
  setupToken: string;
  secret: string;
  qrCodeDataUri: string;
}
// export interface SentinelAuthError{
//   message:string;
//   statusCode:number;
//   code:string;

// }
