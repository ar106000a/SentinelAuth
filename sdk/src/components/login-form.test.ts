import { describe, it, expect, vi, beforeEach } from "vitest";
import "./login-form.js"; // registers the custom element
import type { SentinelAuth } from "../index.js";

function createMockSdk(overrides: Partial<SentinelAuth> = {}): SentinelAuth {
  return {
    login: vi.fn(),
    getSignInProviders: vi.fn().mockResolvedValue({ google: false }),
    hasOAuthCallback: vi.fn().mockReturnValue(false),
    handleOAuthCallback: vi.fn().mockResolvedValue(null),
    signInWithGoogle: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as SentinelAuth;
}

describe("sentinel-auth-login", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("renders email and password fields", () => {
    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);

    const emailInput = el.shadowRoot.querySelector('input[name="email"]');
    const passwordInput = el.shadowRoot.querySelector('input[name="password"]');

    expect(emailInput).toBeTruthy();
    expect(passwordInput).toBeTruthy();
  });

  it("shows an error if SDK is not connected before submit", async () => {
    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);

    const form = el.shadowRoot.querySelector("form");
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true })
    );

    await new Promise((r) => setTimeout(r, 0));

    const errorEl = el.shadowRoot.querySelector(".error");
    expect(errorEl.textContent).toContain("not connected");
  });

  it("calls sdk.login with form values on submit", async () => {
    const mockLogin = vi.fn().mockResolvedValue({
      accessToken: "jwt",
      refreshToken: "rt",
      mfaRequired: false,
      userId: "u1",
    });
    const sdk = createMockSdk({ login: mockLogin });

    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    const emailInput = el.shadowRoot.querySelector('input[name="email"]');
    const passwordInput = el.shadowRoot.querySelector('input[name="password"]');
    emailInput.value = "user@example.com";
    passwordInput.value = "password123";

    const form = el.shadowRoot.querySelector("form");
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true })
    );

    await new Promise((r) => setTimeout(r, 0));

    expect(mockLogin).toHaveBeenCalledWith("user@example.com", "password123");
  });

  it("dispatches sentinel-login-success event on success", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockResolvedValue({
        accessToken: "jwt",
        refreshToken: "rt",
        mfaRequired: false,
        userId: "u1",
      }),
    });

    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    const successHandler = vi.fn();
    el.addEventListener("sentinel-login-success", successHandler);

    const emailInput = el.shadowRoot.querySelector('input[name="email"]');
    const passwordInput = el.shadowRoot.querySelector('input[name="password"]');
    emailInput.value = "user@example.com";
    passwordInput.value = "password123";

    el.shadowRoot
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    await new Promise((r) => setTimeout(r, 0));

    expect(successHandler).toHaveBeenCalledTimes(1);
    expect(successHandler.mock.calls[0][0].detail.userId).toBe("u1");
  });

  it("dispatches sentinel-login-error event and shows message on failure", async () => {
    const sdk = createMockSdk({
      login: vi.fn().mockRejectedValue(new Error("Invalid email or password")),
    });

    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    const errorHandler = vi.fn();
    el.addEventListener("sentinel-login-error", errorHandler);

    el.shadowRoot.querySelector('input[name="email"]').value =
      "user@example.com";
    el.shadowRoot.querySelector('input[name="password"]').value = "wrong";
    el.shadowRoot
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    await new Promise((r) => setTimeout(r, 0));

    expect(errorHandler).toHaveBeenCalledTimes(1);
    const errorEl = el.shadowRoot.querySelector(".error");
    expect(errorEl.textContent).toBe("Invalid email or password");
  });

  it("disables submit button while request is in flight", async () => {
    let resolveLogin!: (v: unknown) => void;
    const pending = new Promise((resolve) => {
      resolveLogin = resolve;
    });

    const sdk = createMockSdk({ login: vi.fn().mockReturnValue(pending) });

    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);
    el.setSdk(sdk);

    el.shadowRoot.querySelector('input[name="email"]').value =
      "user@example.com";
    el.shadowRoot.querySelector('input[name="password"]').value = "password123";
    el.shadowRoot
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    await new Promise((r) => setTimeout(r, 0));

    const button = el.shadowRoot.querySelector('button[type="submit"]');
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("Signing in...");

    resolveLogin({
      accessToken: "jwt",
      refreshToken: "rt",
      mfaRequired: false,
      userId: "u1",
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(button.disabled).toBe(false);
  });

  it("respects a custom --sentinel-primary-color CSS variable", () => {
    const el = document.createElement("sentinel-auth-login") as any;
    el.style.setProperty("--sentinel-primary-color", "#ff0000");
    document.body.appendChild(el);

    const computed = getComputedStyle(el);
    expect(computed.getPropertyValue("--sentinel-primary-color").trim()).toBe(
      "#ff0000"
    );
  });
  it("dispatches sentinel-forgot-password-requested when the link is clicked", () => {
    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);

    const handler = vi.fn();
    el.addEventListener("sentinel-forgot-password-requested", handler);

    el.shadowRoot.querySelector(".forgot-password-link").click();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("keeps the forgot-password link unfilled on hover", () => {
    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);

    const css = el.shadowRoot.querySelector("style").textContent as string;
    const rule = css.match(/\.forgot-password-link:hover[^{]*\{([^}]*)\}/);
    expect(rule?.[1]).toContain("background: none");
  });

  describe("Continue with Google", () => {
    const flush = () => new Promise((r) => setTimeout(r, 0));

    it("stays hidden unless the app has Google sign-in on", async () => {
      const el = document.createElement("sentinel-auth-login") as any;
      document.body.appendChild(el);
      el.setSdk(createMockSdk());
      await flush();
      expect(
        el.shadowRoot.querySelector(".google").classList.contains("visible")
      ).toBe(false);
    });

    it("shows the button and starts Google sign-in on click", async () => {
      const sdk = createMockSdk({
        getSignInProviders: vi.fn().mockResolvedValue({ google: true }),
      });
      const el = document.createElement("sentinel-auth-login") as any;
      document.body.appendChild(el);
      el.setSdk(sdk);
      await flush();
      expect(
        el.shadowRoot.querySelector(".google").classList.contains("visible")
      ).toBe(true);
      el.shadowRoot.querySelector(".google-button").click();
      expect(sdk.signInWithGoogle).toHaveBeenCalledTimes(1);
    });

    it("finishes a return from Google like a password sign-in", async () => {
      const result = { mfaRequired: true, sessionChallenge: "c", userId: "u" };
      const sdk = createMockSdk({
        hasOAuthCallback: vi.fn().mockReturnValue(true),
        handleOAuthCallback: vi.fn().mockResolvedValue(result),
      });
      const el = document.createElement("sentinel-auth-login") as any;
      document.body.appendChild(el);
      const handler = vi.fn();
      el.addEventListener("sentinel-login-success", handler);
      el.setSdk(sdk);
      await flush();
      expect(handler.mock.calls[0][0].detail).toEqual(result);
    });

    it("shows the error when Google sign-in came back with one", async () => {
      const sdk = createMockSdk({
        hasOAuthCallback: vi.fn().mockReturnValue(true),
        handleOAuthCallback: vi
          .fn()
          .mockRejectedValue(new Error("Google sign-in was cancelled.")),
      });
      const el = document.createElement("sentinel-auth-login") as any;
      document.body.appendChild(el);
      el.setSdk(sdk);
      await flush();
      expect(el.shadowRoot.querySelector(".error").textContent).toBe(
        "Google sign-in was cancelled."
      );
      expect(
        el.shadowRoot.querySelector('button[type="submit"]').disabled
      ).toBe(false);
    });
  });

  it("on its own, shows an unconfirmed email as an error and tells the page", async () => {
    const el = document.createElement("sentinel-auth-login") as any;
    document.body.appendChild(el);
    el.setSdk(
      createMockSdk({
        login: vi.fn().mockRejectedValue(
          Object.assign(new Error("We sent a new code."), {
            code: "EMAIL_NOT_VERIFIED",
          })
        ),
      })
    );
    const told = vi.fn();
    document.body.addEventListener("sentinel-email-not-verified", told, {
      once: true,
    });
    const root: ShadowRoot = el.shadowRoot;
    root.querySelector<HTMLInputElement>('[name="email"]')!.value = "me@x.com";
    root.querySelector<HTMLInputElement>('[name="password"]')!.value = "pw";
    root
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));

    expect(root.querySelector(".error")!.textContent).toBe(
      "We sent a new code."
    );
    // The password stays out of an event the whole page can hear.
    expect(told.mock.calls[0][0].detail).toEqual({
      email: "me@x.com",
      message: "We sent a new code.",
    });
  });
});
