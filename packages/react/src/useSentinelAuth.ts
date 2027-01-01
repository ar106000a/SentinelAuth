import { useContext, useCallback } from "react";
import { SentinelAuthContext } from "./SentinelAuthProvider.js";
import type { MfaProof, RegisterOptions } from "@sentinelauth/sdk";
import type {
  LoginResponse,
  UserRegistrationResponse,
  UserVerifyEmailResponse,
  ForgotPasswordResponse,
  ResetPasswordResponse,
  MfaSetupResponse,
  MfaStatusResponse,
  MfaVerifyResponse,
  RecoveryCodesResponse,
  SessionInfo,
} from "@sentinelauth/types";

/**
 * Headless access to every SentinelAuth method, for tenants building
 * fully custom UI rather than using the wrapped components. Mirrors
 * the underlying SDK's method surface exactly -- this hook adds no
 * new behavior, only a React-idiomatic access point to it, thrown
 * loudly if used outside a SentinelAuthProvider (same "fail loud on
 * missing context" discipline as every SDK component's setSdk() guard).
 */
export function useSentinelAuth() {
  const sdk = useContext(SentinelAuthContext);

  if (!sdk) {
    throw new Error(
      "useSentinelAuth() must be used within a <SentinelAuthProvider>."
    );
  }

  const register = useCallback(
    (
      email: string,
      password: string,
      options?: RegisterOptions
    ): Promise<UserRegistrationResponse> =>
      sdk.register(email, password, options),
    [sdk]
  );

  const verifyEmail = useCallback(
    (
      email: string,
      otp: string,
      password?: string
    ): Promise<UserVerifyEmailResponse> =>
      sdk.verifyEmail(email, otp, password),
    [sdk]
  );

  const login = useCallback(
    (email: string, password: string): Promise<LoginResponse> =>
      sdk.login(email, password),
    [sdk]
  );

  const signInWithGoogle = useCallback(
    (options?: { redirectUri?: string }) => sdk.signInWithGoogle(options),
    [sdk]
  );

  const handleOAuthCallback = useCallback(
    (): Promise<LoginResponse | null> => sdk.handleOAuthCallback(),
    [sdk]
  );

  const getSignInProviders = useCallback(() => sdk.getSignInProviders(), [sdk]);

  const logout = useCallback(
    (accessToken?: string) => sdk.logout(accessToken),
    [sdk]
  );

  const refresh = useCallback(() => sdk.refresh(), [sdk]);

  const forgotPassword = useCallback(
    (email: string): Promise<ForgotPasswordResponse> =>
      sdk.forgotPassword(email),
    [sdk]
  );

  const resetPassword = useCallback(
    (
      email: string,
      otp: string,
      newPassword: string
    ): Promise<ResetPasswordResponse> =>
      sdk.resetPassword(email, otp, newPassword),
    [sdk]
  );

  const changePassword = useCallback(
    (
      accessToken: string | undefined,
      change: MfaProof & { code?: string; newPassword: string }
    ) => sdk.changePassword(accessToken, change),
    [sdk]
  );

  const getSessions = useCallback(
    (accessToken?: string): Promise<SessionInfo[]> =>
      sdk.getSessions(accessToken),
    [sdk]
  );

  const endSession = useCallback(
    (accessToken: string | undefined, sessionId: string) =>
      sdk.endSession(accessToken, sessionId),
    [sdk]
  );

  const endOtherSessions = useCallback(
    (accessToken?: string) => sdk.endOtherSessions(accessToken),
    [sdk]
  );

  const getMfaStatus = useCallback(
    (accessToken?: string): Promise<MfaStatusResponse> =>
      sdk.getMfaStatus(accessToken),
    [sdk]
  );

  const sendMfaEmailCode = useCallback(
    (accessToken?: string) => sdk.sendMfaEmailCode(accessToken),
    [sdk]
  );

  const setupMfa = useCallback(
    (
      accessToken: string | undefined,
      proof: MfaProof
    ): Promise<MfaSetupResponse> => sdk.setupMfa(accessToken, proof),
    [sdk]
  );

  const confirmMfa = useCallback(
    (
      accessToken: string | undefined,
      setupToken: string,
      code: string
    ): Promise<RecoveryCodesResponse> =>
      sdk.confirmMfa(accessToken, setupToken, code),
    [sdk]
  );

  const enableMfa = useCallback(
    (accessToken: string | undefined, setupToken: string) =>
      sdk.enableMfa(accessToken, setupToken),
    [sdk]
  );

  const newRecoveryCodes = useCallback(
    (accessToken: string | undefined, proof: MfaProof & { code: string }) =>
      sdk.newRecoveryCodes(accessToken, proof),
    [sdk]
  );

  const disableMfa = useCallback(
    (
      accessToken: string | undefined,
      password: string,
      code: string,
      emailCode?: string
    ) => sdk.disableMfa(accessToken, password, code, emailCode),
    [sdk]
  );

  const verifyMfa = useCallback(
    (sessionChallenge: string, code: string): Promise<MfaVerifyResponse> =>
      sdk.verifyMfa(sessionChallenge, code),
    [sdk]
  );

  const resendMfaCode = useCallback(
    (sessionChallenge: string) => sdk.resendMfaCode(sessionChallenge),
    [sdk]
  );

  const verifyRecoveryCode = useCallback(
    (
      sessionChallenge: string,
      recoveryCode: string
    ): Promise<MfaVerifyResponse> =>
      sdk.verifyRecoveryCode(sessionChallenge, recoveryCode),
    [sdk]
  );

  const startPhoneReplacement = useCallback(
    (
      sessionChallenge: string,
      recoveryCode: string
    ): Promise<MfaSetupResponse> =>
      sdk.startPhoneReplacement(sessionChallenge, recoveryCode),
    [sdk]
  );

  const confirmPhoneReplacement = useCallback(
    (setupToken: string, code: string): Promise<RecoveryCodesResponse> =>
      sdk.confirmPhoneReplacement(setupToken, code),
    [sdk]
  );

  const finishPhoneReplacement = useCallback(
    (setupToken: string): Promise<MfaVerifyResponse> =>
      sdk.finishPhoneReplacement(setupToken),
    [sdk]
  );

  const getAccessToken = useCallback(() => sdk.getAccessToken(), [sdk]);
  const getTransportState = useCallback(() => sdk.getTransportState(), [sdk]);
  const getUser = useCallback(() => sdk.getUser(), [sdk]);
  const getValidAccessToken = useCallback(
    () => sdk.getValidAccessToken(),
    [sdk]
  );

  return {
    register,
    verifyEmail,
    login,
    signInWithGoogle,
    handleOAuthCallback,
    getSignInProviders,
    logout,
    refresh,
    forgotPassword,
    resetPassword,
    changePassword,
    getSessions,
    endSession,
    endOtherSessions,
    getMfaStatus,
    sendMfaEmailCode,
    setupMfa,
    confirmMfa,
    enableMfa,
    newRecoveryCodes,
    disableMfa,
    verifyMfa,
    resendMfaCode,
    verifyRecoveryCode,
    startPhoneReplacement,
    confirmPhoneReplacement,
    finishPhoneReplacement,
    getAccessToken,
    getTransportState,
    getUser,
    getValidAccessToken,
    ready: sdk.ready,
    /** Escape hatch — the raw SDK instance, for anything not wrapped above
     * (e.g. addEventListener("session-expired", ...) from SENT-1147). */
    sdk,
  };
}
