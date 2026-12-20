import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SentinelAuth,
  decodeAccessToken,
  type AuthChangeDetail,
} from "./index.js";
import { mfaPrompt } from "./components/auth-flow.js";
import "./components/otp-input.js";

const API_URL = "https://api.sentinel.local";
const API_KEY = "test-api-key-helpers";
const originalFetch = global.fetch;

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}
function makeToken(claims: Record<string, unknown>): string {
  return `${b64url({ alg: "RS256" })}.${b64url(claims)}.sig`;
}
function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => void store.set(k, v),
    removeItem: async (k: string) => void store.delete(k),
  };
}
function jsonResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ success: status < 400, data }),
  } as Response;
}
const bodyTransport = {
  mode: "body",
  carrier: "body",
  hostUrl: null,
  version: 1,
  migration: "none",
};

describe("session helpers (0.2.0)", () => {
  beforeEach(() => {
    global.fetch = vi.fn();
  });
  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("decodes user claims from an access token", () => {
    const token = makeToken({
      sub: "u1",
      email: "a@b.co",
      tenantId: "t1",
      isVerified: true,
      exp: 2000,
    });
    expect(decodeAccessToken(token)).toEqual({
      id: "u1",
      email: "a@b.co",
      tenantId: "t1",
      isVerified: true,
      expiresAt: 2_000_000,
    });
    expect(decodeAccessToken("garbage")).toBeNull();
    expect(decodeAccessToken(null)).toBeNull();
  });

  it("emits auth-change on sign-in and sign-out, and getUser/isAuthenticated follow", async () => {
    const exp = Math.floor(Date.now() / 1000) + 900;
    const token = makeToken({
      sub: "u1",
      email: "a@b.co",
      tenantId: "t1",
      isVerified: true,
      exp,
    });
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        accessToken: token,
        refreshToken: "rt",
        mfaRequired: false,
        userId: "u1",
        transport: bodyTransport,
      })
    );
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: "ok" }));

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage: memoryStorage(),
    });
    await sdk.ready;
    const seen: Array<AuthChangeDetail> = [];
    const off = sdk.onAuthChange((d) => seen.push(d));

    expect(sdk.isAuthenticated()).toBe(false);
    await sdk.login("a@b.co", "pw");
    expect(sdk.isAuthenticated()).toBe(true);
    expect(sdk.getUser()?.email).toBe("a@b.co");

    await sdk.logout();
    expect(sdk.getUser()).toBeNull();
    expect(seen.map((d) => d.user?.id ?? null)).toEqual(["u1", null]);

    off();
    sdk.dispose();
  });

  it("getValidAccessToken returns the current token, refreshes when near expiry, and is null when signed out", async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage: memoryStorage(),
    });
    await sdk.ready;
    expect(await sdk.getValidAccessToken()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const fresh = makeToken({
      sub: "u1",
      email: "a@b.co",
      exp: Math.floor(Date.now() / 1000) + 900,
    });
    const stale = makeToken({
      sub: "u1",
      email: "a@b.co",
      exp: Math.floor(Date.now() / 1000) + 5,
    });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        accessToken: stale,
        refreshToken: "rt1",
        mfaRequired: false,
        userId: "u1",
        transport: bodyTransport,
      })
    );
    await sdk.login("a@b.co", "pw");

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        accessToken: fresh,
        refreshToken: "rt2",
        transport: bodyTransport,
      })
    );
    expect(await sdk.getValidAccessToken()).toBe(fresh);
    expect(fetchMock.mock.calls[1][0]).toBe(`${API_URL}/api/auth/refresh`);

    expect(await sdk.getValidAccessToken()).toBe(fresh);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    sdk.dispose();
  });

  it("words the MFA step by delivery method", () => {
    expect(mfaPrompt("totp")).toMatch(/authenticator app/);
    expect(mfaPrompt("email")).toMatch(/emailed/);
    expect(mfaPrompt(undefined)).not.toMatch(/authenticator|emailed/);
  });

  it("spreads a whole code typed or autofilled into one box across all boxes", () => {
    const el = document.createElement("sentinel-auth-otp") as HTMLElement;
    document.body.appendChild(el);
    const inputs = Array.from(
      el.shadowRoot!.querySelectorAll("input.digit")
    ) as HTMLInputElement[];
    inputs[0].value = "246810";
    inputs[0].dispatchEvent(new Event("input"));
    expect(inputs.map((i) => i.value).join("")).toBe("246810");
    expect(
      (el.shadowRoot!.querySelector("button") as HTMLButtonElement).disabled
    ).toBe(false);
    el.remove();
  });
});
