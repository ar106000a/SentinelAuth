import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SentinelAuth } from "./index.js";
import { SDK_VERSION } from "./version.js";

describe("the version the SDK reports", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the published one", () => {
    const { version } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(SDK_VERSION).toBe(version);
  });

  it("goes with opening a form, signing in and signing up, and nothing else", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ success: true, data: { mfaRequired: true } })
    );
    vi.stubGlobal("fetch", fetch);
    const sdk = new SentinelAuth({
      apiUrl: "https://api.example.com",
      publishableKey: "pk_key",
    });
    await sdk.getSignInProviders();
    await sdk.login("a@example.com", "SecurePass!1");
    await sdk.register("a@example.com", "SecurePass!1");
    await sdk.forgotPassword("a@example.com");
    const paths = (fetch.mock.calls as unknown as [string][]).map(([url]) =>
      url.replace("https://api.example.com/api/auth/", "")
    );
    expect(paths).toEqual([
      `providers?sdk=${SDK_VERSION}`,
      `login?sdk=${SDK_VERSION}`,
      `register?sdk=${SDK_VERSION}`,
      "forgot-password",
    ]);
  });
});
