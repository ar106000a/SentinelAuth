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
  MfaStatusResponse,
  MfaVerifyResponse,
  RefreshResponse,
} from "@sentinelauth/types";
import {
  SessionManager,
  defaultStorageAdapter,
  type TransportState,
} from "./session-manager.js";

import { decodeAccessToken, type SentinelAuthUser } from "./user.js";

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
