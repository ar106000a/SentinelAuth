import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SentinelAuthProvider } from "./SentinelAuthProvider.js";
import { SentinelAuthRecoveryCodes } from "./SentinelAuthRecoveryCodes.js";

vi.mock("@sentinelauth/sdk", () => ({
  SentinelAuth: vi.fn(function () {
    return {
      ready: Promise.resolve(),
      getUser: vi.fn(() => null),
      getValidAccessToken: vi.fn(),
      onAuthChange: vi.fn(() => () => {}),
    };
  }),
}));

vi.mock("@sentinelauth/sdk/components", () => {
  if (!customElements.get("sentinel-auth-recovery-codes")) {
    customElements.define(
      "sentinel-auth-recovery-codes",
      class extends HTMLElement {
        setSdk = vi.fn();
      }
    );
  }
  return {};
});

describe("SentinelAuthRecoveryCodes", () => {
  it("connects the SDK and calls onRenewed", async () => {
    const onRenewed = vi.fn();
    const { container } = render(
      <SentinelAuthProvider
        apiUrl="https://api.example.com"
        publishableKey="pk_x"
      >
        <SentinelAuthRecoveryCodes onRenewed={onRenewed} />
      </SentinelAuthProvider>
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let el: any;
    await waitFor(() => {
      el = container.querySelector("sentinel-auth-recovery-codes");
      expect(el.setSdk).toHaveBeenCalled();
    });
    el.dispatchEvent(new CustomEvent("sentinel-recovery-codes-renewed"));
    expect(onRenewed).toHaveBeenCalledTimes(1);
  });
});
