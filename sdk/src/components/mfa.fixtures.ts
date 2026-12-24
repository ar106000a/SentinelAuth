/** Shared by the tests of the two-factor components. Not part of the build. */
import { vi } from "vitest";
import type { SentinelAuth } from "../index.js";

export const PHONE = {
  setupToken: "setup-1",
  secret: "JBSWY3DPEHPK3PXP",
  qrCodeDataUri: "data:image/png;base64,abc123",
};

export function createMfaSdk(
  overrides: Partial<SentinelAuth> = {}
): SentinelAuth {
  return {
    getValidAccessToken: vi.fn().mockResolvedValue("token123"),
    getMfaStatus: vi.fn().mockResolvedValue({
      mfaEnabled: true,
      hasPassword: true,
      recoveryCodesLeft: 10,
    }),
    ...overrides,
  } as unknown as SentinelAuth;
}

/** An element inside a component that is itself inside `el`. */
export const inside = (el: any, component: string, selector: string) =>
  el.shadowRoot.querySelector(component).shadowRoot.querySelector(selector);

export function enterCode(otpEl: any, code: string, submit = true) {
  const inputs = Array.from(
    otpEl.shadowRoot.querySelectorAll("input.digit")
  ) as HTMLInputElement[];
  code.split("").forEach((digit, i) => {
    inputs[i].value = digit;
    inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (submit) otpEl.shadowRoot.querySelector("button").click();
}

export async function tick() {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
}
