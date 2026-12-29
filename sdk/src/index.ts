import {
  HttpClient,
  RequestTarget,
  SentinelAuthConfig,
  SentinelAuthError,
  StorageAdapter,
  resolveApiKey,
} from "./client.js";
import { tryGetDeviceFingerprint } from "./fingerprint.js";
import type {
  UserRegistrationResponse,
  UserVerifyEmailResponse,
  LoginResponse,
  ForgotPasswordResponse,
  ResetPasswordResponse,
  MfaSetupResponse,
  MfaStatusResponse,
  MfaVerifyResponse,
  RecoveryCodesResponse,
  RefreshResponse,
} from "@sentinelauth/types";
import {
  SessionManager,
  defaultStorageAdapter,
  type TransportState,
} from "./session-manager.js";

import { decodeAccessToken, type SentinelAuthUser } from "./user.js";
import { withVersion } from "./version.js";

export { SentinelAuthError, defaultStorageAdapter, decodeAccessToken };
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
  TransportWire,
} from "@sentinelauth/types";
export type {
  SentinelAuthConfig,
  StorageAdapter,
  TransportState,
  SentinelAuthUser,
};

/** Detail of the `auth-change` event and argument of `onAuthChange` listeners. */
export interface AuthChangeDetail {
  user: SentinelAuthUser | null;
}

/** Sign-in methods a tenant can turn on besides email and password. */
export interface SignInProviders {
  google: boolean;
  /**
   * Cloudflare Turnstile site key when the app checks sign-ups for bots. The
   * sign-up component uses it by itself; a custom form shows Turnstile's widget
   * with it and passes the answer to register().
   */
  turnstileSiteKey?: string | null;
  /** Where your backend finds the keys to check access tokens with. */
  jwksUrl?: string;
}

export interface RegisterOptions {
  /** The answer from Turnstile's widget, if the app checks for bots. */
  botCheckToken?: string;
}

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

/** Refresh this many ms before expiry in getValidAccessToken(). */
const EXPIRY_SKEW_MS = 30_000;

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

/** Asked for again before two-factor is changed: one of the two. */
export interface MfaProof {
  password?: string;
  /** From `sendMfaEmailCode()`, for accounts without a password. */
  emailCode?: string;
}

export class SentinelAuth extends EventTarget {
  private http: HttpClient;
  private sessionManager: SessionManager;
  private mfaTarget: RequestTarget | null = null;
  private apiKey: string;
  private oauthCallback: Promise<LoginResponse | null> | null = null;
  readonly ready: Promise<void>;

  constructor(config: SentinelAuthConfig) {
    super();
    if (!config.apiUrl) throw new Error("SentinelAuth: apiUrl is required");
    const apiKey = resolveApiKey(config);
    this.apiKey = apiKey;

    if (
      "tokenTransport" in config &&
      (config as Record<string, unknown>).tokenTransport !== undefined
    ) {
      console.warn(
        "SentinelAuth: 'tokenTransport' option is removed and ignored; transport mode is configured per-tenant on the server."
      );
    }

    this.http = new HttpClient({ apiUrl: config.apiUrl, apiKey });
    this.sessionManager = new SessionManager(this.http, {
      apiUrl: config.apiUrl,
      apiKey,
      storage: config.storage,
      onSessionExpired: () => {
        this.dispatchEvent(new CustomEvent("session-expired"));
      },
      onSignedOut: () => {
        this.dispatchEvent(new CustomEvent("signed-out"));
      },
      onAccessTokenChanged: (token) => {
        this.dispatchEvent(
          new CustomEvent<AuthChangeDetail>("auth-change", {
            detail: { user: decodeAccessToken(token) },
          })
        );
      },
      onTransportChanged: (state) => {
        this.dispatchEvent(
          new CustomEvent("transport-changed", { detail: state })
        );
      },
    });
    this.ready = this.sessionManager.ready;
    this.http.attachSessionManager(this.sessionManager);
  }

  getTransportState(): TransportState {
    return this.sessionManager.getTransportState();
  }

  setAccessToken(accessToken: string): void {
    this.sessionManager.setAccessToken(accessToken);
  }

  getAccessToken(): string | null {
    return this.sessionManager.getAccessToken();
  }

  /** The signed-in user from the current access token, or null when signed out. */
  getUser(): SentinelAuthUser | null {
    return decodeAccessToken(this.sessionManager.getAccessToken());
  }

  /** True when an access token is held in memory. Await `ready` first on page load. */
  isAuthenticated(): boolean {
    return this.sessionManager.getAccessToken() !== null;
  }

  /**
   * An access token that is valid for at least the next 30 seconds,
   * refreshing first when needed. Use it to call your own backend:
   * `Authorization: Bearer ${await auth.getValidAccessToken()}`.
   * Resolves to null when there is no session.
   */
  async getValidAccessToken(): Promise<string | null> {
    await this.ready;
    const token = this.sessionManager.getAccessToken();
    // `ready` has already restored any stored session, so no token means signed out.
    if (!token) return null;
    const user = decodeAccessToken(token);
    if (!user?.expiresAt || user.expiresAt - Date.now() > EXPIRY_SKEW_MS) {
      return token;
    }
    try {
      return await this.sessionManager.refreshIfNeeded();
    } catch {
      return null;
    }
  }

  /**
   * Subscribe to sign-in, sign-out, token refresh and cross-tab changes.
   * Returns an unsubscribe function.
   */
  onAuthChange(listener: (detail: AuthChangeDetail) => void): () => void {
    const handler = (e: Event) =>
      listener((e as CustomEvent<AuthChangeDetail>).detail);
    this.addEventListener("auth-change", handler);
    return () => this.removeEventListener("auth-change", handler);
  }

  // ── Registration & verification ────────────────────────────────────────────

  /**
   * Creates an account and emails a code for verifyEmail(). For an account
   * whose email was never confirmed, it sends a new code instead.
   *
   * Throws an error with the code BOT_CHECK_FAILED if the app checks sign-ups
   * for bots and `botCheckToken` is missing, expired or already used.
   */
  async register(
    email: string,
    password: string,
    options: RegisterOptions = {}
  ): Promise<UserRegistrationResponse> {
    return this.http.post<UserRegistrationResponse>(
      withVersion("/api/auth/register"),
      {
        email,
        password,
        botCheckToken: options.botCheckToken,
      }
    );
  }

  /**
   * Confirms an email address with the emailed code. Pass the password the
   * person just typed at sign-up or sign-in: it becomes the account's
   * password, so one set earlier by someone else who used their email never
   * counts. Without it, an account that was claimed twice has no password
   * until the person resets it.
   */
  async verifyEmail(
    email: string,
    otp: string,
    password?: string
  ): Promise<UserVerifyEmailResponse> {
    return this.http.post<UserVerifyEmailResponse>("/api/auth/verify-email", {
      email,
      otp,
      password,
    });
  }

  // ── Login lifecycle ─────────────────────────────────────────────────────────

  /**
   * Signs in. If the email was never confirmed, this emails a new code and
   * throws an error with the code EMAIL_NOT_VERIFIED: ask for the emailed code,
   * call verifyEmail() with this same password, then sign in again.
   */
  async login(email: string, password: string): Promise<LoginResponse> {
    const fingerprint = await tryGetDeviceFingerprint();
    const apiTarget: RequestTarget = {
      baseUrl: this.http.getApiUrl(),
      credentials: "omit",
    };
    let target = this.sessionManager.getLoginTarget();
    let result: LoginResponse;

    try {
      result = await this.http.postWithTarget<LoginResponse>(
        target,
        withVersion("/api/auth/login"),
        { email, password, fingerprint }
      );
    } catch (err) {
      // Not around the page's own server (@sentinelauth/nextjs): the refresh
      // token would end up in the page, and the server would know no session.
      const isOwnServer = target.baseUrl === globalThis.location?.origin;
      if (
        target.baseUrl !== apiTarget.baseUrl &&
        !isOwnServer &&
        err instanceof TypeError
      ) {
        await this.sessionManager.clearPreferHost();
        target = apiTarget;
        result = await this.http.postWithTarget<LoginResponse>(
          target,
          withVersion("/api/auth/login"),
          { email, password, fingerprint }
        );
      } else {
        throw err;
      }
    }

    return this.finishSignIn(result, target);
  }

  /** Stores the session (or remembers where MFA must be completed). */
  private async finishSignIn(
    result: LoginResponse,
    target: RequestTarget
  ): Promise<LoginResponse> {
    if (result.mfaRequired) {
      this.mfaTarget = target;
      const publicMfa = { ...result };
      delete publicMfa.transport;
      return publicMfa as LoginResponse;
    }

    this.mfaTarget = null;
    this.sessionManager.setAccessToken(result.accessToken);
    await this.sessionManager.reconcile({
      transport: result.transport,
      refreshToken: result.refreshToken,
    });

    const publicResult = { ...result };
    delete publicResult.refreshToken;
    delete publicResult.transport;
    return publicResult as LoginResponse;
  }

  // ── Sign in with Google ─────────────────────────────────────────────────────

  /** Which extra sign-in methods this app has turned on in the dashboard. */
  async getSignInProviders(): Promise<SignInProviders> {
    return this.http.get<SignInProviders>(withVersion("/api/auth/providers"));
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

  async logout(accessToken?: string): Promise<{ message: string }> {
    const token = accessToken ?? this.sessionManager.getAccessToken();
    try {
      const storedRefresh = await this.sessionManager.getRefreshToken();
      const result = await this.http.post<{ message: string }>(
        "/api/auth/logout",
        storedRefresh ? { refreshToken: storedRefresh } : {},
        token ? { "X-User-Token": token } : {}
      );
      return result;
    } finally {
      await this.sessionManager.clearSession();
      this.dispatchEvent(new CustomEvent("signed-out"));
    }
  }

  /** Explicit refresh, if a tenant wants to trigger one manually rather
   * than relying purely on the automatic 401 interceptor. */
  async refresh(): Promise<RefreshResponse> {
    const accessToken = await this.sessionManager.refreshIfNeeded();
    return { accessToken };
  }

  // ── Password reset ──────────────────────────────────────────────────────────

  async forgotPassword(email: string): Promise<ForgotPasswordResponse> {
    return this.http.post<ForgotPasswordResponse>("/api/auth/forgot-password", {
      email,
    });
  }

  async resetPassword(
    email: string,
    otp: string,
    newPassword: string
  ): Promise<ResetPasswordResponse> {
    return this.http.post<ResetPasswordResponse>("/api/auth/reset-password", {
      email,
      otp,
      newPassword,
    });
  }

  // ── MFA setup & management ──────────────────────────────────────────────────

  /**
   * Whether the signed-in user has two-factor authentication on. Asks the
   * API, so the answer is the same on every device and domain.
   */
  async getMfaStatus(accessToken?: string): Promise<MfaStatusResponse> {
    const token = accessToken ?? (await this.getValidAccessToken());
    return this.http.get<MfaStatusResponse>("/api/auth/mfa/status", {
      "X-User-Token": this.resolveToken(token ?? undefined),
    });
  }

  /**
   * For accounts without a password (`hasPassword: false`): emails a code to
   * use as `emailCode` below.
   */
  async sendMfaEmailCode(accessToken?: string): Promise<{ message: string }> {
    return this.mfaSetting("email-code", {}, accessToken);
  }

  /**
   * Step 1 of 3 to turn two-factor on: the QR code for an authenticator app.
   * Asks for the password (or emailed code) again.
   */
  async setupMfa(
    accessToken: string | undefined,
    proof: MfaProof
  ): Promise<MfaSetupResponse> {
    return this.mfaSetting("setup", proof, accessToken);
  }

  /**
   * Step 2 of 3: the app's first code. Returns the recovery codes. Show them
   * now: nobody can read them again.
   */
  async confirmMfa(
    accessToken: string | undefined,
    setupToken: string,
    code: string
  ): Promise<RecoveryCodesResponse> {
    return this.mfaSetting("confirm", { setupToken, code }, accessToken);
  }

  /**
   * Step 3 of 3, once the user has saved the codes: two-factor is on. Also
   * the last step of `newRecoveryCodes()`.
   */
  async enableMfa(
    accessToken: string | undefined,
    setupToken: string
  ): Promise<{ message: string }> {
    return this.mfaSetting("enable", { setupToken }, accessToken);
  }

  /**
   * New recovery codes. The old ones keep working until `enableMfa()` is
   * called with the `setupToken`.
   */
  async newRecoveryCodes(
    accessToken: string | undefined,
    proof: MfaProof & { code: string }
  ): Promise<RecoveryCodesResponse & { setupToken: string }> {
    return this.mfaSetting("recovery-codes", proof, accessToken);
  }

  /** `password` is empty for accounts without one: pass `emailCode`. */
  async disableMfa(
    accessToken: string | undefined,
    password: string,
    code: string,
    emailCode?: string
  ): Promise<{ message: string }> {
    const proof = { password: password || undefined, emailCode };
    return this.mfaSetting("disable", { ...proof, code }, accessToken);
  }

  private mfaSetting<T>(
    path: string,
    body: object,
    accessToken?: string
  ): Promise<T> {
    return this.http.post<T>(`/api/auth/mfa/${path}`, body, {
      "X-User-Token": this.resolveToken(accessToken),
    });
  }

  // ── The second step of a sign-in ────────────────────────────────────────────

  async verifyMfa(
    sessionChallenge: string,
    code: string
  ): Promise<MfaVerifyResponse> {
    return this.finishSecondStep("verify", { sessionChallenge, code });
  }

  /**
   * Emails another code for the same sign-in, up to two times. Only when
   * `mfaMethod` is "email". Earlier codes keep working until they expire.
   */
  async resendMfaCode(sessionChallenge: string): Promise<{ message: string }> {
    return this.secondStep("resend", { sessionChallenge });
  }

  /** In place of the phone, once. `recoveryCodesLeft` says how many remain. */
  async verifyRecoveryCode(
    sessionChallenge: string,
    recoveryCode: string
  ): Promise<MfaVerifyResponse> {
    return this.finishSecondStep("verify", { sessionChallenge, recoveryCode });
  }

  /**
   * For a lost phone: a recovery code starts the setup of a new one. Then
   * `confirmPhoneReplacement()` and `finishPhoneReplacement()`, which signs
   * in. Until then the old phone keeps working.
   */
  async startPhoneReplacement(
    sessionChallenge: string,
    recoveryCode: string
  ): Promise<MfaSetupResponse> {
    return this.secondStep("recover", { sessionChallenge, recoveryCode });
  }

  /** The new app's first code. Returns new recovery codes to show once. */
  async confirmPhoneReplacement(
    setupToken: string,
    code: string
  ): Promise<RecoveryCodesResponse> {
    return this.secondStep("recover/confirm", { setupToken, code });
  }

  /** The codes are saved: the new phone counts, and the user is signed in. */
  async finishPhoneReplacement(setupToken: string): Promise<MfaVerifyResponse> {
    return this.finishSecondStep("recover/finish", { setupToken });
  }

  /** Goes to the server the sign-in started on, however many tries it takes. */
  private secondStep<T>(path: string, body: object): Promise<T> {
    return this.http.postWithTarget<T>(
      this.mfaTarget ?? this.sessionManager.getLoginTarget(),
      `/api/auth/mfa/${path}`,
      body
    );
  }

  private async finishSecondStep(
    path: string,
    body: object
  ): Promise<MfaVerifyResponse> {
    const result = await this.secondStep<MfaVerifyResponse>(path, body);
    this.mfaTarget = null;

    this.sessionManager.setAccessToken(result.accessToken);
    await this.sessionManager.reconcile({
      transport: result.transport,
      refreshToken: result.refreshToken,
    });

    const publicResult = { ...result };
    delete publicResult.refreshToken;
    delete publicResult.transport;
    return publicResult;
  }

  dispose(): void {
    this.sessionManager.dispose();
  }

  private resolveToken(explicit?: string): string {
    const token = explicit ?? this.sessionManager.getAccessToken();
    if (!token) {
      throw new SentinelAuthError(
        "SentinelAuth: no access token available. Log in first, or pass one explicitly.",
        "AUTHENTICATION_ERR",
        401
      );
    }
    return token;
  }
}

export default SentinelAuth;
