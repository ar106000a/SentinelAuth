import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signingKey, stubSettings } from "./testing";

// The key set is remembered between calls, so every test starts afresh.
async function freshModule() {
  vi.resetModules();
  return import("./token");
}

describe("readToken", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    stubSettings();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("gives the session of a valid token, and fetches the keys once", async () => {
    const key = await signingKey("k1");
    fetchMock.mockImplementation(async () => Response.json(key.jwks));
    const { readToken } = await freshModule();
    const token = await key.accessToken();

    expect(await readToken(token)).toEqual({
      user: { id: "u-1", email: "ada@example.com", isVerified: true },
      sessionId: "s-1",
      token,
      expiresAt: expect.any(Number),
    });
    await readToken(token);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses expired tokens, but forgives 5 seconds of clock difference", async () => {
    const key = await signingKey("k1");
    fetchMock.mockImplementation(async () => Response.json(key.jwks));
    const { readToken } = await freshModule();
    expect(await readToken(await key.accessToken({}, -3))).not.toBeNull();
    expect(await readToken(await key.accessToken({}, -10))).toBeNull();
  });

  it("refuses other issuers, other tenants' keys, unsigned and broken tokens", async () => {
    const [key, stranger] = [await signingKey("k1"), await signingKey("k1")];
    fetchMock.mockImplementation(async () => Response.json(key.jwks));
    const { readToken } = await freshModule();
    const [, payload] = (await key.accessToken()).split(".");
    const none = `${btoa('{"alg":"none"}').replace(/=/g, "")}.${payload}.`;

    expect(
      await readToken(await key.accessToken({}, 900, "someone"))
    ).toBeNull();
    expect(await readToken(await stranger.accessToken())).toBeNull();
    expect(
      await readToken(await (await signingKey("k2")).accessToken())
    ).toBeNull();
    expect(await readToken(none)).toBeNull();
    expect(await readToken("nonsense")).toBeNull();
  });

  it("throws when the keys can't be loaded: that isn't a sign-out", async () => {
    const key = await signingKey("k1");
    const { readToken } = await freshModule();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(readToken(await key.accessToken())).rejects.toThrow(
      /SENTINEL_JWKS_URL/
    );
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    await expect(readToken(await key.accessToken())).rejects.toThrow(
      /SENTINEL_JWKS_URL/
    );
  });
});
