import { beforeEach, describe, expect, it, vi } from "vitest";
import "./recovery-codes.js";
import type { SentinelAuth } from "../index.js";
import { createMfaSdk, enterCode, inside, tick } from "./mfa.fixtures.js";

async function mount(overrides: Partial<SentinelAuth> = {}) {
  const sdk = createMfaSdk({
    newRecoveryCodes: vi
      .fn()
      .mockResolvedValue({ setupToken: "s1", recoveryCodes: ["NEW-1"] }),
    enableMfa: vi.fn().mockResolvedValue({ message: "ok" }),
    ...overrides,
  });
  const el = document.createElement("sentinel-auth-recovery-codes") as any;
  document.body.appendChild(el);
  el.setSdk(sdk);
  await tick();
  const step = () => el.shadowRoot.querySelector(".step.active")?.dataset.step;
  return { el, sdk, step };
}

describe("sentinel-auth-recovery-codes", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("says how many are left, and nothing while two-factor is off", async () => {
    const { el } = await mount();
    expect(el.shadowRoot.querySelector(".left").textContent).toContain("10");

    const off = await mount({
      getMfaStatus: vi
        .fn()
        .mockResolvedValue({ mfaEnabled: false, hasPassword: true }),
    });
    expect(off.step()).toBeUndefined();
  });

  it("replaces the codes after password and app code, once they are saved", async () => {
    const { el, sdk, step } = await mount();
    const renewed = vi.fn();
    el.addEventListener("sentinel-recovery-codes-renewed", renewed);
    el.shadowRoot.querySelector(".start-btn").click();
    expect(step()).toBe("prove");

    inside(el, "sentinel-auth-proof", ".password-input").value = "pw";
    enterCode(
      el.shadowRoot.querySelector("sentinel-auth-otp"),
      "123456",
      false
    );
    el.shadowRoot.querySelector(".prove-btn").click();
    await tick();
    expect(sdk.newRecoveryCodes).toHaveBeenCalledWith("token123", {
      password: "pw",
      code: "123456",
    });
    const phone = (selector: string) =>
      inside(el, "sentinel-auth-new-phone", selector);
    expect(phone(".codes").textContent).toContain("NEW-1");
    expect(sdk.enableMfa).not.toHaveBeenCalled();

    phone(".saved").click();
    phone(".finish-btn").click();
    await tick();
    expect(sdk.enableMfa).toHaveBeenCalledWith("token123", "s1");
    expect(renewed).toHaveBeenCalledTimes(1);
    expect(step()).toBe("idle");
  });
});
