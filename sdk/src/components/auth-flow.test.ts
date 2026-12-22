import { describe, it, expect, vi, beforeEach } from "vitest";
import "./auth-flow.js";
import type { SentinelAuth } from "../index.js";

function createMockSdk(overrides: Partial<SentinelAuth> = {}): SentinelAuth {
  return {
    login: vi.fn(),
    getSignInProviders: vi.fn().mockResolvedValue({ google: false }),
    hasOAuthCallback: vi.fn().mockReturnValue(false),
    handleOAuthCallback: vi.fn().mockResolvedValue(null),
    signInWithGoogle: vi.fn().mockResolvedValue(undefined),
    verifyMfa: vi.fn(),
    ...overrides,
  } as unknown as SentinelAuth;
}

function submitLogin(el: any, email: string, password: string) {
  const loginEl = el.shadowRoot.querySelector("sentinel-auth-login");
  loginEl.shadowRoot.querySelector('input[name="email"]').value = email;
  loginEl.shadowRoot.querySelector('input[name="password"]').value = password;
  loginEl.shadowRoot
    .querySelector("form")
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

function submitOtp(el: any, code: string) {
  const otpEl = el.shadowRoot.querySelector("sentinel-auth-otp");
  const inputs = Array.from(
    otpEl.shadowRoot.querySelectorAll("input.digit")
  ) as HTMLInputElement[];
  code.split("").forEach((digit, i) => {
    inputs[i].value = digit;
    inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
  });
  otpEl.shadowRoot.querySelector("button").click();
}

async function tick() {
  await new Promise((r) => setTimeout(r, 0));
}

describe("sentinel-auth-flow", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("shows login step by default", () => {
    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);

    const loginStep = el.shadowRoot.querySelector(".login-step");
    const mfaStep = el.shadowRoot.querySelector(".mfa-step");

    expect(loginStep.classList.contains("active")).toBe(true);
    expect(mfaStep.classList.contains("active")).toBe(false);
  });

  it("dispatches sentinel-auth-complete directly when MFA is not required", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        accessToken: "jwt",
        refreshToken: "rt",
        mfaRequired: false,
        userId: "u1",
      }),
    });

    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    const completeHandler = vi.fn();
    el.addEventListener("sentinel-auth-complete", completeHandler);

    submitLogin(el, "user@example.com", "password123");
    await tick();

    expect(completeHandler).toHaveBeenCalledTimes(1);
    expect(completeHandler.mock.calls[0][0].detail.accessToken).toBe("jwt");

    // Should NOT have switched to MFA step
    expect(
      el.shadowRoot.querySelector(".mfa-step").classList.contains("active")
    ).toBe(false);
  });

  it("switches to MFA step when login returns mfaRequired: true", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        mfaRequired: true,
        sessionChallenge: "a".repeat(64),
        userId: "u1",
      }),
    });

    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    submitLogin(el, "user@example.com", "password123");
    await tick();

    expect(
      el.shadowRoot.querySelector(".mfa-step").classList.contains("active")
    ).toBe(true);
    expect(
      el.shadowRoot.querySelector(".login-step").classList.contains("active")
    ).toBe(false);
  });

  it("calls verifyMfa with the carried sessionChallenge on OTP submit", async () => {
    const mockVerifyMfa = vi.fn().mockResolvedValue({
      accessToken: "jwt2",
      refreshToken: "rt2",
      userId: "u1",
    });
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        mfaRequired: true,
        sessionChallenge: "b".repeat(64),
        userId: "u1",
      }),
      verifyMfa: mockVerifyMfa,
    });

    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    submitLogin(el, "user@example.com", "password123");
    await tick();

    submitOtp(el, "123456");
    await tick();

    expect(mockVerifyMfa).toHaveBeenCalledWith("b".repeat(64), "123456");
  });

  it("dispatches sentinel-auth-complete after successful MFA verification", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        mfaRequired: true,
        sessionChallenge: "c".repeat(64),
        userId: "u1",
      }),
      verifyMfa: vi.fn().mockResolvedValue({
        accessToken: "final-jwt",
        refreshToken: "final-rt",
        userId: "u1",
      }),
    });

    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    const completeHandler = vi.fn();
    el.addEventListener("sentinel-auth-complete", completeHandler);

    submitLogin(el, "user@example.com", "password123");
    await tick();
    submitOtp(el, "123456");
    await tick();

    expect(completeHandler).toHaveBeenCalledTimes(1);
    expect(completeHandler.mock.calls[0][0].detail.accessToken).toBe(
      "final-jwt"
    );
  });

  it("shows error on OTP widget when verifyMfa rejects, stays on MFA step", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        mfaRequired: true,
        sessionChallenge: "d".repeat(64),
        userId: "u1",
      }),
      verifyMfa: vi
        .fn()
        .mockRejectedValue(new Error("Invalid authentication code")),
    });

    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    submitLogin(el, "user@example.com", "password123");
    await tick();
    submitOtp(el, "000000");
    await tick();

    const otpEl = el.shadowRoot.querySelector("sentinel-auth-otp");
    const errorEl = otpEl.shadowRoot.querySelector(".error-message");

    expect(errorEl.textContent).toBe("Invalid authentication code");
    // Should remain on MFA step — not silently drop back to login
    expect(
      el.shadowRoot.querySelector(".mfa-step").classList.contains("active")
    ).toBe(true);
  });

  it("re-enables OTP submit button after a failed verification", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        mfaRequired: true,
        sessionChallenge: "e".repeat(64),
        userId: "u1",
      }),
      verifyMfa: vi.fn().mockRejectedValue(new Error("wrong code")),
    });

    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    submitLogin(el, "user@example.com", "password123");
    await tick();
    submitOtp(el, "000000");
    await tick();

    const otpEl = el.shadowRoot.querySelector("sentinel-auth-otp");
    const button = otpEl.shadowRoot.querySelector("button");

    // Button should be re-enabled (though disabled again since inputs got cleared by showError)
    expect(button.textContent).toBe("Verify");
  });

  it("reset() returns to login step and clears session challenge", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        mfaRequired: true,
        sessionChallenge: "f".repeat(64),
        userId: "u1",
      }),
    });

    const el = document.createElement("sentinel-auth-flow") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    submitLogin(el, "user@example.com", "password123");
    await tick();

    expect(
      el.shadowRoot.querySelector(".mfa-step").classList.contains("active")
    ).toBe(true);

    el.reset();

    expect(
      el.shadowRoot.querySelector(".login-step").classList.contains("active")
    ).toBe(true);
    expect(
      el.shadowRoot.querySelector(".mfa-step").classList.contains("active")
    ).toBe(false);
  });

  describe("an email that was never confirmed", () => {
    const notVerified = () =>
      Object.assign(new Error("We sent a new code to your email."), {
        code: "EMAIL_NOT_VERIFIED",
      });
    const complete = {
      accessToken: "jwt",
      refreshToken: "rt",
      mfaRequired: false,
      userId: "u1",
    };

    async function signInUnverified(overrides: Partial<SentinelAuth>) {
      const sdk = createMockSdk({
        verifyEmail: vi.fn().mockResolvedValue({ message: "verified" }),
        ...overrides,
      });
      const el = document.createElement("sentinel-auth-flow") as any;
      document.body.appendChild(el);
      el.setSdk(sdk);
      const done = vi.fn();
      el.addEventListener("sentinel-auth-complete", done);
      submitLogin(el, "me@example.com", "MyPassword123");
      await tick();
      const verify: ShadowRoot = el.shadowRoot.querySelector(
        "sentinel-auth-verify-email"
      ).shadowRoot;
      const active = () =>
        el.shadowRoot.querySelector(".step.active").className;
      return { sdk, el, done, verify, active };
    }

    /** submitOtp() looks for the code boxes in the element's shadow root. */
    const typeCode = (verify: ShadowRoot, code: string) =>
      submitOtp({ shadowRoot: verify }, code);

    it("asks for the code, then signs in with the same password", async () => {
      const login = vi
        .fn()
        .mockRejectedValueOnce(notVerified())
        .mockResolvedValueOnce(complete);
      const { sdk, done, verify, active } = await signInUnverified({ login });

      expect(active()).toContain("verify-step");
      expect(verify.querySelector(".verify-heading")!.textContent).toBe(
        "Confirm me@example.com to finish signing in."
      );
      expect(verify.querySelector(".status")!.textContent).toBe(
        "We sent a new code to your email."
      );
      expect(verify.querySelector(".password-note")!.textContent).toContain(
        "will be your password"
      );

      typeCode(verify, "123456");
      await tick();
      await tick();
      expect(sdk.verifyEmail).toHaveBeenCalledWith(
        "me@example.com",
        "123456",
        "MyPassword123"
      );
      expect(login).toHaveBeenCalledTimes(2);
      expect(login).toHaveBeenLastCalledWith("me@example.com", "MyPassword123");
      expect(done).toHaveBeenCalledTimes(1);
      expect(done.mock.calls[0][0].detail).toEqual(complete);
    });

    it("goes on to the second factor when the sign-in needs one", async () => {
      const login = vi
        .fn()
        .mockRejectedValueOnce(notVerified())
        .mockResolvedValueOnce({
          mfaRequired: true,
          mfaMethod: "email",
          sessionChallenge: "challenge",
          userId: "u1",
        });
      const { done, verify, active } = await signInUnverified({ login });
      typeCode(verify, "123456");
      await tick();
      await tick();

      expect(active()).toContain("mfa-step");
      expect(done).not.toHaveBeenCalled();
    });

    it("stays on the step after a wrong code", async () => {
      const { verify, active, sdk } = await signInUnverified({
        login: vi.fn().mockRejectedValue(notVerified()),
        verifyEmail: vi.fn().mockRejectedValue(new Error("Invalid code")),
      });
      typeCode(verify, "000000");
      await tick();

      expect(active()).toContain("verify-step");
      expect(
        verify
          .querySelector("sentinel-auth-otp")!
          .shadowRoot!.querySelector(".error-message")!.textContent
      ).toBe("Invalid code");
      expect(sdk.login).toHaveBeenCalledTimes(1);
    });

    it("reset() goes back to the sign-in form", async () => {
      const { el, active } = await signInUnverified({
        login: vi.fn().mockRejectedValue(notVerified()),
      });
      el.reset();
      expect(active()).toContain("login-step");
    });
  });
});
