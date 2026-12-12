import {
  HttpClient,
  RequestTarget,
  SentinelAuthConfig,
  SentinelAuthError,
  StorageAdapter,
} from "./client.js";
import { tryGetDeviceFingerprint } from "./fingerprint.js";
import type {
  UserRegistrationResponse,
  UserVerifyEmailResponse,
  LoginResponse,
  ForgotPasswordResponse,
  ResetPasswordResponse,
  MfaSetupResponse,
  MfaVerifyResponse,
  RefreshResponse,
} from "@sentinelauth/types";
import {
  SessionManager,
  defaultStorageAdapter,
  type TransportState,
} from "./session-manager.js";

export { SentinelAuthError, defaultStorageAdapter };
export type { SentinelAuthConfig, StorageAdapter, TransportState };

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

export class SentinelAuth extends EventTarget {
  private http: HttpClient;
  private sessionManager: SessionManager;
  private mfaTarget: RequestTarget | null = null;
  readonly ready: Promise<void>;

  constructor(config: SentinelAuthConfig) {
    super();
    if (!config.apiUrl) throw new Error("SentinelAuth: apiUrl is required");
    if (!config.apiKey) throw new Error("SentinelAuth: apiKey is required");

    if (
      "tokenTransport" in config &&
      (config as Record<string, unknown>).tokenTransport !== undefined
    ) {
      console.warn(
        "SentinelAuth: 'tokenTransport' option is removed and ignored; transport mode is configured per-tenant on the server."
      );
    }

    this.http = new HttpClient(config);
    this.sessionManager = new SessionManager(this.http, {
      apiUrl: config.apiUrl,
      apiKey: config.apiKey,
      storage: config.storage,
      onSessionExpired: () => {
        this.dispatchEvent(new CustomEvent("session-expired"));
      },
      onSignedOut: () => {
        this.dispatchEvent(new CustomEvent("signed-out"));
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

  // ── Registration & verification ────────────────────────────────────────────

  async register(
    email: string,
    password: string
  ): Promise<UserRegistrationResponse> {
    return this.http.post<UserRegistrationResponse>("/api/auth/register", {
      email,
      password,
    });
  }

  async verifyEmail(
    email: string,
    otp: string
  ): Promise<UserVerifyEmailResponse> {
    return this.http.post<UserVerifyEmailResponse>("/api/auth/verify-email", {
      email,
      otp,
    });
  }

  // ── Login lifecycle ─────────────────────────────────────────────────────────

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
        "/api/auth/login",
        { email, password, fingerprint }
      );
    } catch (err) {
      if (target.baseUrl !== apiTarget.baseUrl && err instanceof TypeError) {
        await this.sessionManager.clearPreferHost();
        target = apiTarget;
        result = await this.http.postWithTarget<LoginResponse>(
          target,
          "/api/auth/login",
          { email, password, fingerprint }
        );
      } else {
        throw err;
      }
    }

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

  async logout(accessToken?: string): Promise<{ message: string }> {
    const token = accessToken ?? this.sessionManager.getAccessToken();
    if (!token) {
      throw new SentinelAuthError(
        "Sentinel: No Access token found to logout",
        "AUTHENTICATION_ERROR",
        401
      );
    }
    const storedRefresh = await this.sessionManager.getRefreshToken();
    try {
      const result = await this.http.post<{ message: string }>(
        "/api/auth/logout",
        storedRefresh ? { refreshToken: storedRefresh } : {},
        { "X-User-Token": token }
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

  async setupMfa(accessToken?: string): Promise<MfaSetupResponse> {
    const token = this.resolveToken(accessToken);
    const result = await this.http.post<MfaSetupResponse>(
      "/api/auth/mfa/setup",
      {},
      { "X-User-Token": token }
    );
    return result;
  }

  async enableMfa(
    accessToken: string | undefined,
    code: string
  ): Promise<{ message: string }> {
    const token = this.resolveToken(accessToken);
    return this.http.post<{ message: string }>(
      "/api/auth/mfa/enable",
      { code },
      { "X-User-Token": token }
    );
  }

  async disableMfa(
    accessToken: string | undefined,
    password: string,
    code: string
  ): Promise<{ message: string }> {
    return this.http.post<{ message: string }>(
      "/api/auth/mfa/disable",
      { password, code },
      { "X-User-Token": this.resolveToken(accessToken) }
    );
  }

  // ── MFA login challenge completion ──────────────────────────────────────────

  async verifyMfa(
    sessionChallenge: string,
    code: string
  ): Promise<MfaVerifyResponse> {
    const target = this.mfaTarget ?? this.sessionManager.getLoginTarget();
    this.mfaTarget = null;

    const result = await this.http.postWithTarget<MfaVerifyResponse>(
      target,
      "/api/auth/mfa/verify",
      {
        sessionChallenge,
        code,
      }
    );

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
