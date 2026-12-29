import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settings } from "./config";
import { API, JWKS_URL, stubSettings } from "./testing";

describe("settings", () => {
  beforeEach(() => stubSettings());
  afterEach(() => vi.unstubAllEnvs());

  it("reads the four settings", () => {
    vi.stubEnv("NEXT_PUBLIC_SENTINEL_API_URL", `${API}/`);
    expect(settings()).toEqual({
      apiUrl: API,
      publishableKey: "pk_test",
      secretKey: "sk_test",
      jwksUrl: JWKS_URL,
    });
  });

  it.each([
    "NEXT_PUBLIC_SENTINEL_API_URL",
    "NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY",
    "SENTINEL_SECRET_KEY",
    "SENTINEL_JWKS_URL",
  ])("names %s when it is missing", (name) => {
    vi.stubEnv(name, "");
    expect(() => settings()).toThrow(name);
  });

  it("notices the two keys in each other's place, without printing them", () => {
    vi.stubEnv("SENTINEL_SECRET_KEY", "pk_oops");
    expect(() => settings()).toThrow(/SENTINEL_SECRET_KEY.*sk_/);
    stubSettings({ NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY: "sk_leaked" });
    expect(() => settings()).toThrow(
      /NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY.*pk_/
    );
    expect(() => settings()).not.toThrow(/sk_leaked/);
  });
});
