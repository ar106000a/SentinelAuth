const ACRONYMS: Record<string, string> = {
  mfa: "MFA",
  gdpr: "GDPR",
  ip: "IP",
};

/**
 * Plain-language labels for the events the API writes to risk_logs.
 * Anything not listed (a newer API) still shows, title-cased.
 */
const EVENT_LABELS: Record<string, string> = {
  login_success: "Sign-in succeeded",
  login_failed: "Sign-in failed",
  logout: "Signed out",
  oauth_linked: "Google sign-in linked",
  oauth_failed: "Google sign-in failed",
  mfa_triggered: "MFA challenge issued",
  mfa_success: "MFA passed",
  mfa_failed: "MFA code wrong",
  mfa_enabled: "MFA turned on",
  mfa_disabled: "MFA turned off",
  mfa_recovery_code_used: "Signed in with a recovery code",
  mfa_recovery_codes_renewed: "New recovery codes made",
  mfa_phone_replacement_started: "Phone replacement started",
  mfa_phone_replaced: "Phone replaced with a recovery code",
  mfa_reset: "MFA reset by you",
  password_changed: "Password changed",
  session_ended: "Signed out on another device",
  user_blocked: "User blocked by you",
  user_unblocked: "User unblocked by you",
  account_frozen: "Account frozen by its owner",
  account_unfrozen: "Account unfrozen",
  tenant_mfa_enabled: "Dashboard: 2FA turned on",
  tenant_mfa_disabled: "Dashboard: 2FA turned off",
  tenant_mfa_failed: "Dashboard: 2FA code wrong",
  tenant_mfa_recovery_code_used: "Dashboard: recovery code used",
  tenant_mfa_recovery_codes_renewed: "Dashboard: new recovery codes",
  tenant_mfa_phone_replacement_started: "Dashboard: phone replacement started",
  tenant_mfa_phone_replaced: "Dashboard: phone replaced",
  tenant_mfa_reset_requested: "Dashboard: 2FA reset requested",
  tenant_mfa_reset_cancelled: "Dashboard: 2FA reset stopped",
  tenant_mfa_reset: "Dashboard: 2FA reset",
  tenant_account_frozen: "Dashboard: login frozen",
  tenant_account_unfrozen: "Dashboard: login unfrozen",
  tenant_suspended: "Account suspended by SentinelAuth",
  tenant_resumed: "Account no longer suspended",
  tenant_closed: "Account closed",
  tenant_reopened: "Account opened again",
  tenant_exported: "Users exported by SentinelAuth",
  user_registered: "User registered",
  email_verified: "Email verified",
  password_reset_requested: "Password reset requested",
  password_reset_completed: "Password reset completed",
  refresh_token_reuse_detected: "Stolen refresh token blocked",
  impossible_travel_detected: "Impossible travel",
  velocity_anomaly_detected: "Velocity anomaly",
  credential_stuffing_detected: "Credential stuffing",
  gdpr_user_deleted: "User deleted (GDPR)",
  tenant_password_reset: "Admin password reset",
  tenant_password_changed: "Dashboard: password changed",
  tenant_session_ended: "Dashboard: another device signed out",
  tenant_audit_exported: "Dashboard: audit log exported",
  tenant_webhook_added: "Webhook added",
  tenant_webhook_changed: "Webhook changed",
  tenant_webhook_deleted: "Webhook deleted",
  key_rotated: "API keys rotated",
  secret_key_rolled: "Secret key rolled",
  previous_secret_key_revoked: "Old secret key turned off",
  publishable_key_rolled: "Publishable key rolled",
  signing_key_rotated: "Signing key rotated",
  transport_changed: "Token transport changed",
  settings_updated: "Settings changed",
  plan_changed: "Plan changed",
  extra_emails_changed: "Extra emails changed",
  bot_check_skipped: "Bot check skipped",
  bot_check_refused: "Bot check refused a sign-up",
};

/** Groups for the event filter, in display order. */
export const EVENT_GROUPS: { label: string; all: string; types: string[] }[] = [
  {
    label: "Sign-in",
    all: "All sign-in events",
    types: [
      "login_success",
      "login_failed",
      "logout",
      "oauth_linked",
      "oauth_failed",
    ],
  },
  {
    label: "MFA",
    all: "All MFA events",
    types: [
      "mfa_triggered",
      "mfa_success",
      "mfa_failed",
      "mfa_enabled",
      "mfa_disabled",
      "mfa_recovery_code_used",
      "mfa_recovery_codes_renewed",
      "mfa_phone_replacement_started",
      "mfa_phone_replaced",
      "mfa_reset",
    ],
  },
  {
    label: "Account",
    all: "All account events",
    types: [
      "user_registered",
      "email_verified",
      "password_reset_requested",
      "password_reset_completed",
      "password_changed",
      "session_ended",
      "user_blocked",
      "user_unblocked",
      "account_frozen",
      "account_unfrozen",
      "gdpr_user_deleted",
    ],
  },
  {
    label: "Threats",
    all: "All threat events",
    types: [
      "refresh_token_reuse_detected",
      "impossible_travel_detected",
      "velocity_anomaly_detected",
      "credential_stuffing_detected",
    ],
  },
  {
    label: "Admin",
    all: "All admin events",
    types: [
      "secret_key_rolled",
      "previous_secret_key_revoked",
      "publishable_key_rolled",
      "signing_key_rotated",
      "key_rotated",
      "settings_updated",
      "transport_changed",
      "plan_changed",
      "extra_emails_changed",
      "bot_check_skipped",
      "bot_check_refused",
      "tenant_password_reset",
      "tenant_password_changed",
      "tenant_session_ended",
      "tenant_audit_exported",
      "tenant_webhook_added",
      "tenant_webhook_changed",
      "tenant_webhook_deleted",
      "tenant_mfa_enabled",
      "tenant_mfa_disabled",
      "tenant_mfa_failed",
      "tenant_mfa_recovery_code_used",
      "tenant_mfa_recovery_codes_renewed",
      "tenant_mfa_phone_replacement_started",
      "tenant_mfa_phone_replaced",
      "tenant_mfa_reset_requested",
      "tenant_mfa_reset_cancelled",
      "tenant_mfa_reset",
      "tenant_account_frozen",
      "tenant_account_unfrozen",
      "tenant_suspended",
      "tenant_resumed",
      "tenant_closed",
      "tenant_reopened",
      "tenant_exported",
    ],
  },
];

/** Events that carry a risk score: the moments the engine judged a sign-in. */
export const SCORED_EVENT_TYPES = [
  "login_success",
  "mfa_triggered",
  "mfa_success",
];

export const THREAT_EVENT_TYPES = new Set(EVENT_GROUPS[3].types);

export function formatEventType(eventType: string): string {
  return (
    EVENT_LABELS[eventType] ??
    eventType
      .split("_")
      .map(
        (word) => ACRONYMS[word] ?? word.charAt(0).toUpperCase() + word.slice(1)
      )
      .join(" ")
  );
}

const REASON_LABELS: Record<string, string> = {
  wrong_password: "Wrong password",
  unknown_email: "Unknown email",
  email_not_verified: "Email not verified",
  google_exchange_failed: "Google didn't confirm the sign-in",
  unreachable: "Couldn't reach Cloudflare",
  secret_key_refused: "Cloudflare refused the secret key",
  not_passed: "Cloudflare refused the answer: a bot, or an expired answer",
  no_answer:
    "The form sent no answer: blocked in the browser, a website address missing from your Turnstile widget, or your own form without the widget",
  no_answer_old_sdk: "No answer sent: an SDK older than 0.4.0, or a script",
  link_needs_password: "Email exists; not a Gmail or Workspace address",
  user_enrolled: "User has MFA on",
  risk_threshold: "Risk above threshold",
  velocity_forced: "Many IPs on the account",
  wrong_passwords_new_device:
    "New or unrecognized browser after several wrong passwords",
  "not recorded": "Not recorded (older rows)",
};

export function formatReason(reason: string): string {
  return REASON_LABELS[reason] ?? formatEventType(reason);
}
