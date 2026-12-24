import { beforeEach, describe, expect, it, vi } from "vitest";
import "./mfa-setup.js";
import type { SentinelAuth } from "../index.js";
import {
  createMfaSdk,
  enterCode,
  inside,
  PHONE,
  tick,
} from "./mfa.fixtures.js";

const CODES = ["AAAA-1", "BBBB-2"];

async function mount(overrides: Partial<SentinelAuth> = {}) {
  const sdk = createMfaSdk({
    setupMfa: vi.fn().mockResolvedValue(PHONE),
    confirmMfa: vi.fn().mockResolvedValue({ recoveryCodes: CODES }),
    enableMfa: vi.fn().mockResolvedValue({ message: "on" }),
    ...overrides,
  });
  const el = document.createElement("sentinel-auth-mfa-setup") as any;
  document.body.appendChild(el);
  el.setSdk(sdk);
  await tick();
  const complete = vi.fn();
  el.addEventListener("sentinel-mfa-setup-complete", complete);
  const step = () =>
    el.shadowRoot.querySelector(".step.active").dataset.step as string;
  const phone = (selector: string) =>
    inside(el, "sentinel-auth-new-phone", selector);
  const prove = async (password: string) => {
    inside(el, "sentinel-auth-proof", ".password-input").value = password;
    el.shadowRoot.querySelector(".prove-btn").click();
    await tick();
  };
  return { el, sdk, complete, step, phone, prove };
}

describe("sentinel-auth-mfa-setup", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("starts with a button and asks the API for nothing yet", async () => {
    const { el, sdk, step } = await mount();
    expect(step()).toBe("idle");
    el.shadowRoot.querySelector(".start-btn").click();
    await tick();
    expect(step()).toBe("prove");
    expect(sdk.setupMfa).not.toHaveBeenCalled();
  });

  it("asks people to sign in again without a session", async () => {
    const { el, step } = await mount({
      getValidAccessToken: vi.fn().mockResolvedValue(null),
    });
    await el.start();
    expect(step()).toBe("idle");
    expect(el.shadowRoot.querySelector(".form-error").textContent).toContain(
      "sign in again"
    );
  });

  it("turns two-factor on only after the codes are saved", async () => {
    const { el, sdk, complete, step, phone, prove } = await mount();
    await el.start();
    await prove("");
    expect(sdk.setupMfa).not.toHaveBeenCalled();

    await prove("MyPassword!1");
    expect(sdk.setupMfa).toHaveBeenCalledWith("token123", {
      password: "MyPassword!1",
    });
    expect(step()).toBe("phone");
    expect(phone(".qr-wrap img").src).toBe(PHONE.qrCodeDataUri);
    expect(phone(".secret").textContent).toBe(PHONE.secret);

    phone(".continue-btn").click();
    enterCode(phone("sentinel-auth-otp"), "123456");
    await tick();
    expect(sdk.confirmMfa).toHaveBeenCalledWith(
      "token123",
      PHONE.setupToken,
      "123456"
    );
    expect(phone(".codes").textContent).toContain("AAAA-1");
    expect(phone(".finish-btn").disabled).toBe(true);
    expect(sdk.enableMfa).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();

    phone(".saved").click();
    phone(".finish-btn").click();
    await tick();
    expect(sdk.enableMfa).toHaveBeenCalledWith("token123", PHONE.setupToken);
    expect(complete).toHaveBeenCalledTimes(1);
    // Nothing secret stays in the page.
    expect(phone(".codes").textContent).toBe("");
    expect(phone(".secret").textContent).toBe("");
  });

  it("uses an emailed code for accounts without a password", async () => {
    const { el, sdk } = await mount({
      getMfaStatus: vi
        .fn()
        .mockResolvedValue({ mfaEnabled: false, hasPassword: false }),
      sendMfaEmailCode: vi.fn().mockResolvedValue({ message: "sent" }),
    });
    await el.start();
    inside(el, "sentinel-auth-proof", ".send-btn").click();
    await tick();
    expect(sdk.sendMfaEmailCode).toHaveBeenCalled();
    inside(el, "sentinel-auth-proof", ".email-code-input").value = " 654321";
    el.shadowRoot.querySelector(".prove-btn").click();
    await tick();
    expect(sdk.setupMfa).toHaveBeenCalledWith("token123", {
      emailCode: "654321",
    });
  });

  it("shows what went wrong where it went wrong", async () => {
    const { el, phone, prove, step, sdk } = await mount({
      setupMfa: vi
        .fn()
        .mockRejectedValueOnce(new Error("Invalid password!"))
        .mockResolvedValue(PHONE),
      confirmMfa: vi.fn().mockRejectedValue(new Error("Wrong code")),
    });
    await el.start();
    await prove("wrong");
    expect(step()).toBe("prove");
    expect(inside(el, "sentinel-auth-proof", ".error").textContent).toBe(
      "Invalid password!"
    );
    await prove("right");
    phone(".continue-btn").click();
    enterCode(phone("sentinel-auth-otp"), "000000");
    await tick();
    expect(
      phone("sentinel-auth-otp").shadowRoot.querySelector(".error-message")
        .textContent
    ).toBe("Wrong code");
    expect(sdk.enableMfa).not.toHaveBeenCalled();
  });

  it("reset() starts over and forgets the key", async () => {
    const { el, phone, prove, step } = await mount();
    await el.start();
    await prove("MyPassword!1");
    el.reset();
    expect(step()).toBe("idle");
    expect(phone(".secret").textContent).toBe("");
    expect(inside(el, "sentinel-auth-proof", ".password-input").value).toBe("");
  });
});
