import { SentinelAuthError, type SentinelAuthConfig } from "./client.js";
import { SentinelAuthCore } from "./core.js";
import { tryGetDeviceFingerprint } from "./fingerprint.js";
import type { LoginResponse } from "@sentinelauth/types";

export {
  SentinelAuthError,
  defaultStorageAdapter,
  decodeAccessToken,
} from "./core.js";
export type {
  UserRegistrationResponse,
  UserVerifyEmailResponse,
  LoginResponse,
  LoginSuccessResponse,
  LoginMfaResponse,
  ForgotPasswordResponse,
  ResetPasswordResponse,
  MfaSetupResponse,
  MfaStatusResponse,
  MfaVerifyResponse,
  RecoveryCodesResponse,
  RefreshResponse,
  SessionInfo,
  TransportWire,
  SentinelAuthConfig,
  StorageAdapter,
  TransportState,
  SentinelAuthUser,
  AuthChangeDetail,
  SignInProviders,
  RegisterOptions,
  MfaProof,
} from "./core.js";

const OAUTH_VERIFIER_KEY = "sentinel_oauth_verifier";

/** Messages for the `sentinel_error` codes Google sign-in can return with. */
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google sign-in was cancelled.",
  google_not_enabled: "Google sign-in isn't available for this app.",
  google_failed: "Google sign-in didn't work. Please try again.",
  email_not_verified:
    "Your Google account's email address isn't verified with Google.",
  account_exists:
    "An account with this email already exists. Sign in with your password.",
  signups_paused:
    "This app isn't accepting new sign-ups right now. Please try again later.",
};

function randomBase64Url(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64Url(buf);
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return base64Url(new Uint8Array(digest));
}

function base64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export { SentinelAuthLoginElement } from "./components/login-form.js";
export { SentinelAuthOtpElement } from "./components/otp-input.js";
export { SentinelAuthFlowElement } from "./components/auth-flow.js";
export { SentinelAuthRegisterElement } from "./components/register-form.js";
export { SentinelAuthRegisterFlowElement } from "./components/register-flow.js";
export { SentinelAuthForgotPasswordElement } from "./components/forgot-password-form.js";
export { SentinelAuthResetPasswordElement } from "./components/reset-password-form.js";
export { SentinelAuthPasswordResetFlowElement } from "./components/password-reset-flow.js";
export { SentinelAuthMfaSetupElement } from "./components/mfa-setup.js";
export { SentinelAuthLogoutElement } from "./components/logout-button.js";
export { SentinelAuthMfaDisableElement } from "./components/mfa-disable.js";

/** The client for a web page. */
export class SentinelAuth extends SentinelAuthCore {
  private oauthCallback: Promise<LoginResponse | null> | null = null;

  constructor(config: SentinelAuthConfig) {
    super(config, { getDeviceId: tryGetDeviceFingerprint });
  }

  /**
   * Sends the browser to Google. After Google, the user returns to
   * `redirectUri` (default: the current page), where `handleOAuthCallback()`
   * finishes the sign-in. `redirectUri` must be on an allowed origin.
   */
  async signInWithGoogle(
    options: { redirectUri?: string } = {}
  ): Promise<void> {
    if (typeof window === "undefined") {
      throw new Error("SentinelAuth: signInWithGoogle() runs in a browser.");
    }
    const redirectUri =
      options.redirectUri ?? window.location.origin + window.location.pathname;
    const verifier = randomBase64Url(32);
    window.sessionStorage.setItem(OAUTH_VERIFIER_KEY, verifier);
    const params = new URLSearchParams({
      publishable_key: this.apiKey,
      redirect_uri: redirectUri,
      code_challenge: await sha256Base64Url(verifier),
    });
    window.location.assign(
      `${this.http.getApiUrl()}/oauth/google/start?${params.toString()}`
    );
  }

  /** True when the current URL is a return from Google sign-in. */
  hasOAuthCallback(): boolean {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.has("sentinel_code") || params.has("sentinel_error");
  }

  /**
   * Finishes Google sign-in on the page Google returned to. Returns null when
   * the URL isn't such a return; otherwise the same result as `login()`
   * (which may require MFA). Removes the code from the address bar. Safe to
   * call more than once: later calls share the first one's result.
   */
  handleOAuthCallback(): Promise<LoginResponse | null> {
    if (!this.oauthCallback && this.hasOAuthCallback()) {
      this.oauthCallback = this.runOAuthCallback();
    }
    return this.oauthCallback ?? Promise.resolve(null);
  }

  private async runOAuthCallback(): Promise<LoginResponse> {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("sentinel_code");
    const error = url.searchParams.get("sentinel_error");
    url.searchParams.delete("sentinel_code");
    url.searchParams.delete("sentinel_error");
    window.history.replaceState(window.history.state, "", url.toString());

    const verifier = window.sessionStorage.getItem(OAUTH_VERIFIER_KEY);
    window.sessionStorage.removeItem(OAUTH_VERIFIER_KEY);

    if (error || !code) {
      const reason = error ?? "google_failed";
      throw new SentinelAuthError(
        OAUTH_ERROR_MESSAGES[reason] ?? OAUTH_ERROR_MESSAGES.google_failed,
        reason,
        400
      );
    }
    if (!verifier) {
      throw new SentinelAuthError(
        "Google sign-in must finish in the tab it started in. Please try again.",
        "OAUTH_VERIFIER_MISSING",
        400
      );
    }

    const fingerprint = await tryGetDeviceFingerprint();
    const target = this.sessionManager.getLoginTarget();
    const result = await this.http.postWithTarget<LoginResponse>(
      target,
      "/api/auth/oauth/exchange",
      { code, codeVerifier: verifier, fingerprint }
    );
    return this.finishSignIn(result, target);
  }
}

export default SentinelAuth;
