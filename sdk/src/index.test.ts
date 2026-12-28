import { withVersion } from "./version.js";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
vi.mock("@fingerprintjs/fingerprintjs", () => ({
  default: {
    load: vi.fn(),
  },
}));
import { SentinelAuth, SentinelAuthError } from "./index.js";
import FingerprintJS from "@fingerprintjs/fingerprintjs";
import { clearFingerprintCache } from "./fingerprint.js";

const originalFetch = global.fetch;

beforeEach(() => {
  if (typeof localStorage !== "undefined") localStorage.clear();
  global.fetch = vi.fn();
  clearFingerprintCache();
  vi.mocked(FingerprintJS.load).mockReset();
  vi.mocked(FingerprintJS.load).mockResolvedValue({
    get: vi.fn().mockResolvedValue({ visitorId: "default-test-fingerprint" }),
  });
});

afterEach(() => {
  global.fetch = originalFetch;
});

function mockFetchResponse(body: unknown, status = 200) {
  (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
}

describe("SentinelAuth", () => {
  it("throws if apiUrl is missing", () => {
    expect(
      () => new SentinelAuth({ apiUrl: "", publishableKey: "pk_key" })
    ).toThrow("apiUrl is required");
  });

  it("throws if apiKey is missing", () => {
    expect(
      () =>
        new SentinelAuth({
          apiUrl: "https://api.example.com",
          publishableKey: "",
        })
    ).toThrow("publishableKey is required");
  });

  it("register calls the correct endpoint", async () => {
    mockFetchResponse({ success: true, data: { message: "check your email" } });

    const sdk = new SentinelAuth({
      apiUrl: "https://api.example.com",
      publishableKey: "pk_key",
    });

    await sdk.register("user@example.com", "password123");

    const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(url).toBe(withVersion("https://api.example.com/api/auth/register"));
    expect(JSON.parse(options.body)).toEqual({
      email: "user@example.com",
      password: "password123",
    });
  });

  it("login returns typed response", async () => {
    mockFetchResponse({
      success: true,
      data: {
        accessToken: "jwt",
        refreshToken: "rt",
        mfaRequired: false,
        userId: "u1",
      },
    });

    const sdk = new SentinelAuth({
      apiUrl: "https://api.example.com",
      publishableKey: "pk_key",
    });

    const result = await sdk.login("user@example.com", "password123");
    expect(result.mfaRequired).toBe(false);
  });

  it("logout sends X-User-Token header", async () => {
    mockFetchResponse({ success: true, data: { message: "logged out" } });

    const sdk = new SentinelAuth({
      apiUrl: "https://api.example.com",
      publishableKey: "pk_key",
    });

    await sdk.logout("some-jwt-token");

    const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(options.headers["X-User-Token"]).toBe("some-jwt-token");
  });
  it("login sends fingerprint in request body", async () => {
    vi.mocked(FingerprintJS.load).mockResolvedValueOnce({
      get: vi.fn().mockResolvedValue({ visitorId: "sdk-test-fingerprint" }),
    });

    mockFetchResponse({
      success: true,
      data: {
        accessToken: "jwt",
        refreshToken: "rt",
        mfaRequired: false,
        userId: "u1",
      },
    });

    const sdk = new SentinelAuth({
      apiUrl: "https://api.example.com",
      publishableKey: "pk_key",
    });
    await sdk.login("user@example.com", "password123");

    const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0];
    const body = JSON.parse(options.body);
    expect(body.fingerprint).toBe("sdk-test-fingerprint");
  });

  it("login sends null fingerprint if FingerprintJS fails", async () => {
    vi.mocked(FingerprintJS.load).mockRejectedValueOnce(new Error("blocked"));

    mockFetchResponse({
      success: true,
      data: {
        accessToken: "jwt",
        refreshToken: "rt",
        mfaRequired: false,
        userId: "u1",
      },
    });

    const sdk = new SentinelAuth({
      apiUrl: "https://api.example.com",
      publishableKey: "pk_key",
    });
    await sdk.login("user@example.com", "password123");

    const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0];
    const body = JSON.parse(options.body);
    expect(body.fingerprint).toBeNull();
  });

  describe("password reset", () => {
    it("forgotPassword calls the correct endpoint", async () => {
      mockFetchResponse({
        success: true,
        data: {
          message: "If this email is registered, a reset code has been sent.",
        },
      });

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      const result = await sdk.forgotPassword("user@example.com");

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/forgot-password");
      expect(JSON.parse(options.body)).toEqual({ email: "user@example.com" });
      expect(result.message).toContain("reset code");
    });

    it("resetPassword sends email, otp, and newPassword", async () => {
      mockFetchResponse({
        success: true,
        data: {
          message:
            "Password reset successfully. Please log in with your new password.",
        },
      });

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      await sdk.resetPassword("user@example.com", "123456", "NewPassword!123");

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/reset-password");
      expect(JSON.parse(options.body)).toEqual({
        email: "user@example.com",
        otp: "123456",
        newPassword: "NewPassword!123",
      });
    });

    it("resetPassword propagates SentinelAuthError on invalid OTP", async () => {
      mockFetchResponse(
        {
          success: false,
          error: {
            message: "Invalid or expired reset code",
            code: "AUTHENTICATION_ERROR",
          },
        },
        401
      );

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });

      await expect(
        sdk.resetPassword("user@example.com", "000000", "NewPassword!123")
      ).rejects.toThrow(SentinelAuthError);
    });
  });

  describe("MFA management", () => {
    it("setupMfa sends X-User-Token and returns secret + QR code", async () => {
      mockFetchResponse({
        success: true,
        data: {
          secret: "JBSWY3DPEHPK3PXP",
          qrCodeDataUri: "data:image/png;base64,abc",
        },
      });

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      const result = await sdk.setupMfa("some-access-token", {
        password: "MyPassword!123",
      });

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/mfa/setup");
      expect(options.headers["X-User-Token"]).toBe("some-access-token");
      expect(JSON.parse(options.body)).toEqual({ password: "MyPassword!123" });
      expect(result.secret).toBe("JBSWY3DPEHPK3PXP");
    });

    it("getMfaStatus asks the API with X-User-Token", async () => {
      mockFetchResponse({ success: true, data: { mfaEnabled: true } });

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      const result = await sdk.getMfaStatus("some-access-token");

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/mfa/status");
      expect(options.method).toBe("GET");
      expect(options.headers["X-User-Token"]).toBe("some-access-token");
      expect(result).toEqual({ mfaEnabled: true });
    });

    it("getMfaStatus rejects when signed out", async () => {
      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });

      await expect(sdk.getMfaStatus()).rejects.toThrow(SentinelAuthError);
    });

    it("enableMfa sends the setup token and X-User-Token", async () => {
      mockFetchResponse({
        success: true,
        data: { message: "MFA enabled successfully" },
      });

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      await sdk.enableMfa("some-access-token", "setup-1");

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/mfa/enable");
      expect(options.headers["X-User-Token"]).toBe("some-access-token");
      expect(JSON.parse(options.body)).toEqual({ setupToken: "setup-1" });
    });

    it("disableMfa sends password, code, and X-User-Token", async () => {
      mockFetchResponse({
        success: true,
        data: { message: "MFA disabled successfully" },
      });

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      await sdk.disableMfa("some-access-token", "MyPassword!123", "123456");

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/mfa/disable");
      expect(options.headers["X-User-Token"]).toBe("some-access-token");
      expect(JSON.parse(options.body)).toEqual({
        password: "MyPassword!123",
        code: "123456",
      });
    });

    it.each([
      [
        "sendMfaEmailCode",
        (sdk: SentinelAuth) => sdk.sendMfaEmailCode("token"),
        "email-code",
        {},
      ],
      [
        "confirmMfa",
        (sdk: SentinelAuth) => sdk.confirmMfa("token", "setup-1", "123456"),
        "confirm",
        { setupToken: "setup-1", code: "123456" },
      ],
      [
        "newRecoveryCodes",
        (sdk: SentinelAuth) =>
          sdk.newRecoveryCodes("token", { password: "pw", code: "123456" }),
        "recovery-codes",
        { password: "pw", code: "123456" },
      ],
      [
        "disableMfa without a password",
        (sdk: SentinelAuth) => sdk.disableMfa("token", "", "123456", "654321"),
        "disable",
        { code: "123456", emailCode: "654321" },
      ],
    ] as const)("%s", async (_name, call, path, body) => {
      mockFetchResponse({ success: true, data: {} });
      await call(
        new SentinelAuth({
          apiUrl: "https://api.example.com",
          publishableKey: "pk_key",
        })
      );
      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe(`https://api.example.com/api/auth/mfa/${path}`);
      expect(options.headers["X-User-Token"]).toBe("token");
      expect(JSON.parse(options.body)).toEqual(body);
    });

    it("disableMfa propagates error on wrong password", async () => {
      mockFetchResponse(
        {
          success: false,
          error: { message: "Invalid password", code: "AUTHENTICATION_ERROR" },
        },
        401
      );

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });

      await expect(
        sdk.disableMfa("token", "WrongPassword", "123456")
      ).rejects.toThrow(SentinelAuthError);
    });
  });

  describe("MFA login challenge completion", () => {
    it("verifyMfa sends sessionChallenge and code WITHOUT an X-User-Token", async () => {
      mockFetchResponse({
        success: true,
        data: { accessToken: "jwt", refreshToken: "rt", userId: "u1" },
      });

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      const result = await sdk.verifyMfa("a".repeat(64), "123456");

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/mfa/verify");
      expect(JSON.parse(options.body)).toEqual({
        sessionChallenge: "a".repeat(64),
        code: "123456",
      });
      // Deliberately no X-User-Token — the user isn't authenticated yet at this point
      expect(options.headers["X-User-Token"]).toBeUndefined();
      expect(result.accessToken).toBe("jwt");
    });

    it("resendMfaCode asks for another emailed code for the same sign-in", async () => {
      mockFetchResponse({ success: true, data: { message: "Sent" } });
      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });

      const result = await sdk.resendMfaCode("a".repeat(64));

      const [url, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      expect(url).toBe("https://api.example.com/api/auth/mfa/resend");
      expect(JSON.parse(options.body)).toEqual({
        sessionChallenge: "a".repeat(64),
      });
      expect(result).toEqual({ message: "Sent" });
    });

    it("signs in with a recovery code, or with a new phone", async () => {
      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });
      const signedIn = { accessToken: "jwt", refreshToken: "rt", userId: "u1" };
      const lastCall = () => {
        const [url, options] = (
          global.fetch as ReturnType<typeof vi.fn>
        ).mock.calls
          .filter(([called]) => called.includes("/mfa/"))
          .at(-1)!;
        expect(options.headers["X-User-Token"]).toBeUndefined();
        return [url.split("/mfa/")[1], JSON.parse(options.body)];
      };

      mockFetchResponse({ success: true, data: signedIn });
      const once = await sdk.verifyRecoveryCode("challenge", "AAAA");
      expect(lastCall()).toEqual([
        "verify",
        { sessionChallenge: "challenge", recoveryCode: "AAAA" },
      ]);
      expect(once).toEqual({ accessToken: "jwt", userId: "u1" });

      mockFetchResponse({ success: true, data: { setupToken: "s1" } });
      await sdk.startPhoneReplacement("challenge", "BBBB");
      expect(lastCall()).toEqual([
        "recover",
        { sessionChallenge: "challenge", recoveryCode: "BBBB" },
      ]);

      mockFetchResponse({ success: true, data: { recoveryCodes: [] } });
      await sdk.confirmPhoneReplacement("s1", "123456");
      expect(lastCall()).toEqual([
        "recover/confirm",
        { setupToken: "s1", code: "123456" },
      ]);

      mockFetchResponse({ success: true, data: signedIn });
      const moved = await sdk.finishPhoneReplacement("s1");
      expect(lastCall()).toEqual(["recover/finish", { setupToken: "s1" }]);
      expect(moved).toEqual({ accessToken: "jwt", userId: "u1" });
      expect(sdk.getAccessToken()).toBe("jwt");
    });

    it("verifyMfa propagates error on invalid code", async () => {
      mockFetchResponse(
        {
          success: false,
          error: {
            message: "Invalid authentication code",
            code: "AUTHENTICATION_ERROR",
          },
        },
        401
      );

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });

      await expect(sdk.verifyMfa("a".repeat(64), "000000")).rejects.toThrow(
        SentinelAuthError
      );
    });

    it("verifyMfa propagates error on reused session challenge", async () => {
      mockFetchResponse(
        {
          success: false,
          error: {
            message: "Session challenge already used",
            code: "AUTHENTICATION_ERROR",
          },
        },
        401
      );

      const sdk = new SentinelAuth({
        apiUrl: "https://api.example.com",
        publishableKey: "pk_key",
      });

      await expect(sdk.verifyMfa("a".repeat(64), "123456")).rejects.toThrow(
        SentinelAuthError
      );
    });
  });
});
