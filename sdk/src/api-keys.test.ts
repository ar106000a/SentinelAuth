// Publishable key option, deprecation warnings, and keeping sessions when
// the key changes (switching to the publishable key, or rolling it).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SentinelAuth } from "./index.js";
import { computeMetaKey, computeStorageKey } from "./session-manager.js";

const API_URL = "https://api.example.com";
const originalFetch = global.fetch;

function createTestStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: vi.fn(async (k: string) => store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      store.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      store.delete(k);
    }),
    raw: store,
  };
}

function mockRefresh(accessToken: string, refreshToken: string) {
  (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => ({ success: true, data: { accessToken, refreshToken } }),
  });
}

describe("API key option", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    global.fetch = vi.fn();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("sends the publishable key without warnings", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ success: true, data: { message: "ok" } }),
    });
    const sdk = new SentinelAuth({ apiUrl: API_URL, publishableKey: "pk_abc" });

    await sdk.register("a@example.com", "Password!123");

    const init = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.at(
      -1
    )![1];
    expect(init.headers.Authorization).toBe("Bearer pk_abc");
    expect(warn).not.toHaveBeenCalled();
  });

  it("still accepts the deprecated apiKey option, with a warning", () => {
    new SentinelAuth({ apiUrl: API_URL, apiKey: "pk_abc" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("deprecated"));
  });

  it("warns when a secret key is used in a browser", () => {
    new SentinelAuth({ apiUrl: API_URL, publishableKey: "sk_abc" });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("looks like a secret key")
    );
  });

  it("requires a key", () => {
    expect(() => new SentinelAuth({ apiUrl: API_URL })).toThrow(
      "publishableKey is required"
    );
  });
});

describe("changing the key keeps the stored session", () => {
  beforeEach(() => {
    global.fetch = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("moves the session to the new key's storage and restores it", async () => {
    const storage = createTestStorage();
    // First run with the old key: no stored session, records the pointer.
    await new SentinelAuth({ apiUrl: API_URL, apiKey: "old-key", storage })
      .ready;
    storage.raw.set(computeStorageKey(API_URL, "old-key"), "rt-old");
    storage.raw.set(computeMetaKey(API_URL, "old-key"), '{"marker":"body"}');

    mockRefresh("at-new", "rt-new");
    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: "pk_new",
      storage,
    });
    await sdk.ready;

    expect(sdk.getAccessToken()).toBe("at-new");
    const refreshBody = JSON.parse(
      (global.fetch as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1].body
    );
    expect(refreshBody.refreshToken).toBe("rt-old");
    expect(storage.raw.get(computeStorageKey(API_URL, "pk_new"))).toBe(
      "rt-new"
    );
    expect(storage.raw.has(computeStorageKey(API_URL, "old-key"))).toBe(false);
    expect(storage.raw.has(computeMetaKey(API_URL, "old-key"))).toBe(false);
  });

  it("leaves storage alone when the key is unchanged", async () => {
    const storage = createTestStorage({
      [computeStorageKey(API_URL, "pk_same")]: "rt-same",
    });
    mockRefresh("at-1", "rt-1");
    await new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: "pk_same",
      storage,
    }).ready;
    const writes = storage.setItem.mock.calls.length;

    mockRefresh("at-2", "rt-2");
    await new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: "pk_same",
      storage,
    }).ready;

    const pointerWrites = storage.setItem.mock.calls
      .slice(writes)
      .filter(([k]) => String(k).startsWith("sentinel_active_"));
    expect(pointerWrites).toHaveLength(0);
  });
});
