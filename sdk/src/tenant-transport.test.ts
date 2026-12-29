import { withVersion } from "./version.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SentinelAuth } from "./index.js";
import {
  computeMetaKey,
  computeStorageKey,
  validateHostUrl,
  type TransportMeta,
} from "./session-manager.js";

const API_URL = "https://api.sentinel.local";
const HOST_URL = "https://auth.acme.com";
const API_KEY = "pk_test-api-key-transport";

const originalFetch = global.fetch;

function createSpyStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const events: string[] = [];
  return {
    store,
    events,
    getItem: vi.fn(async (k: string) => store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      events.push(`set:${k}:${v}`);
      store.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      events.push(`rm:${k}`);
      store.delete(k);
    }),
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ success: status < 400, data }),
  } as Response;
}

describe("Phase 5 — SDK transport state, reconcile, forward & reverse migration", () => {
  const storageKey = computeStorageKey(API_URL, API_KEY);
  const metaKey = computeMetaKey(API_URL, API_KEY);

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("validates hostUrl (https required unless page is http, rejects paths/queries/credentials)", () => {
    expect(validateHostUrl("https://auth.acme.com", "https:")).toBe(
      "https://auth.acme.com"
    );
    expect(
      validateHostUrl("http://auth.sentinel.test:3000", "https:")
    ).toBeNull();
    expect(validateHostUrl("http://auth.sentinel.test:3000", "http:")).toBe(
      "http://auth.sentinel.test:3000"
    );
    expect(validateHostUrl("https://auth.acme.com/path", "https:")).toBeNull();
    expect(validateHostUrl("https://auth.acme.com?x=1", "https:")).toBeNull();
    expect(
      validateHostUrl("https://user:pass@auth.acme.com", "https:")
    ).toBeNull();
    expect(validateHostUrl("not-a-url", "https:")).toBeNull();
  });

  it("rejects a bare hostUrl from login metadata before persisting it", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(
      jsonResponse({
        accessToken: "at-login",
        refreshToken: "rt-login",
        mfaRequired: false,
        userId: "u-1",
        transport: {
          mode: "cookie",
          carrier: "body",
          hostUrl: "auth.sentinel.test",
          version: 2,
          migration: "none",
        },
      })
    );

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;
    await sdk.login("u@acme.com", "Pass!123");

    const storedMeta = JSON.parse(storage.store.get(metaKey)!) as TransportMeta;
    expect(storedMeta.hostUrl).toBeNull();
    expect(storedMeta.preferHost).toBe(false);
    expect(sdk.getTransportState().hostUrl).toBeNull();
    sdk.dispose();
  });

  it("falls back to apiUrl when stored metadata contains a bare hostUrl", async () => {
    const storage = createSpyStorage({
      [metaKey]: JSON.stringify({
        marker: "body",
        hostUrl: "auth.sentinel.test",
        version: 2,
        preferHost: true,
        failedAt: null,
        failedVersion: null,
      }),
    });
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(
      jsonResponse({
        accessToken: "at-login",
        refreshToken: "rt-login",
        mfaRequired: false,
        userId: "u-1",
        transport: {
          mode: "body",
          carrier: "body",
          hostUrl: null,
          version: 2,
          migration: "none",
        },
      })
    );

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;
    await sdk.login("u@acme.com", "Pass!123");

    expect(fetchMock).toHaveBeenCalledWith(
      withVersion(`${API_URL}/api/auth/login`),
      expect.any(Object)
    );
    expect(sdk.getTransportState().hostUrl).toBeNull();
    sdk.dispose();
  });

  it("reconciles body/body/body and cookie/cookie/cookie rows", async () => {
    const storage = createSpyStorage();
    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;
    const sessionManager = (sdk as any).sessionManager;

    await sessionManager.reconcile({
      transport: {
        mode: "body",
        carrier: "body",
        hostUrl: null,
        version: 1,
        migration: "none",
      },
      refreshToken: "rt-body",
    });
    expect(storage.store.get(storageKey)).toBe("rt-body");
    expect(sdk.getTransportState().marker).toBe("body");

    sessionManager.meta = {
      marker: "cookie",
      hostUrl: HOST_URL,
      version: 1,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };
    storage.store.set(storageKey, "rt-stale-body");
    await sessionManager.reconcile({
      transport: {
        mode: "cookie",
        carrier: "cookie",
        hostUrl: HOST_URL,
        version: 2,
        migration: "none",
      },
    });

    expect(storage.store.has(storageKey)).toBe(false);
    expect(sdk.getTransportState().marker).toBe("cookie");
    sdk.dispose();
  });

  it("handles cookie/cookie/body by switching to cookie marker and removing body token", async () => {
    const storage = createSpyStorage();
    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    (sdk as any).sessionManager.meta = {
      marker: "body",
      hostUrl: null,
      version: 1,
      preferHost: false,
      failedAt: null,
      failedVersion: null,
    };
    storage.store.set(storageKey, "rt-stale-body");

    await (sdk as any).sessionManager.reconcile({
      transport: {
        mode: "cookie",
        carrier: "cookie",
        hostUrl: HOST_URL,
        version: 2,
        migration: "successful",
      },
    });

    expect(storage.store.has(storageKey)).toBe(false);
    expect(sdk.getTransportState()).toMatchObject({
      marker: "cookie",
      hostUrl: HOST_URL,
      preferHost: true,
    });
    sdk.dispose();
  });

  it("handles cookie/both/body through reconcile and confirms before switching marker", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(
      jsonResponse({
        transport: {
          mode: "cookie",
          carrier: "cookie",
          hostUrl: HOST_URL,
          version: 2,
          migration: "successful",
        },
      })
    );

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;
    (sdk as any).sessionManager.meta = {
      marker: "body",
      hostUrl: HOST_URL,
      version: 2,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };

    await (sdk as any).sessionManager.reconcile({
      transport: {
        mode: "cookie",
        carrier: "both",
        hostUrl: HOST_URL,
        version: 2,
        migration: "pending",
      },
      refreshToken: "rt-both",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `${HOST_URL}/api/auth/transport-confirm`,
      expect.objectContaining({ credentials: "include" })
    );
    expect(storage.store.has(storageKey)).toBe(false);
    expect(sdk.getTransportState().marker).toBe("cookie");
    sdk.dispose();
  });

  it("handles body/body/cookie by storing the token and clearing the old host cookie", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(jsonResponse({ cleared: true }));

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;
    (sdk as any).sessionManager.meta = {
      marker: "cookie",
      hostUrl: HOST_URL,
      version: 2,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };

    await (sdk as any).sessionManager.reconcile({
      transport: {
        mode: "body",
        carrier: "body",
        hostUrl: null,
        version: 3,
        migration: "none",
      },
      refreshToken: "rt-body",
    });

    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${HOST_URL}/api/auth/cookie-clear`,
        expect.objectContaining({ credentials: "include" })
      )
    );
    expect(storage.store.get(storageKey)).toBe("rt-body");
    expect(sdk.getTransportState()).toMatchObject({
      marker: "body",
      hostUrl: null,
    });
    sdk.dispose();
  });

  it("sends every try at the second step to the server that started it", async () => {
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    const sdk = new SentinelAuth({
      apiUrl: "https://api.example.com",
      publishableKey: "pk_key",
    });
    await sdk.ready;
    const target = { baseUrl: "https://auth.acme.com", credentials: "include" };
    (sdk as any).mfaTarget = target;
    const failed = () =>
      new Response(
        JSON.stringify({ success: false, error: { code: "X", message: "x" } }),
        { status: 401 }
      );
    for (const step of [
      () => sdk.verifyMfa("c", "000000"),
      () => sdk.verifyMfa("c", "111111"),
      () => sdk.startPhoneReplacement("c", "AAAA"),
      () => sdk.finishPhoneReplacement("s"),
    ]) {
      fetchMock.mockResolvedValueOnce(failed());
      await expect(step()).rejects.toThrow();
      expect(fetchMock.mock.lastCall![0]).toMatch(/^https:\/\/auth\.acme\.com/);
    }
  });

  it("strips refreshToken and transport from all public return values (login, verifyMfa, refresh)", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;

    // 1. Login -> mfaRequired
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        mfaRequired: true,
        sessionChallenge: "chal-1",
        userId: "u-1",
        transport: {
          mode: "body",
          carrier: "body",
          hostUrl: null,
          version: 1,
          migration: "none",
        },
      })
    );

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    const mfaRes = await sdk.login("u@acme.com", "Pass!123");
    expect((mfaRes as any).transport).toBeUndefined();

    // 2. verifyMfa -> body success
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        accessToken: "at-1",
        refreshToken: "rt-1",
        userId: "u-1",
        transport: {
          mode: "body",
          carrier: "body",
          hostUrl: null,
          version: 1,
          migration: "none",
        },
      })
    );
    const verifyRes = await sdk.verifyMfa("chal-1", "123456");
    expect(verifyRes).toEqual({ accessToken: "at-1", userId: "u-1" });
    expect((verifyRes as any).refreshToken).toBeUndefined();
    expect((verifyRes as any).transport).toBeUndefined();

    // 3. refresh -> body success
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        accessToken: "at-2",
        refreshToken: "rt-2",
        transport: {
          mode: "body",
          carrier: "body",
          hostUrl: null,
          version: 1,
          migration: "none",
        },
      })
    );
    const refreshRes = await sdk.refresh();
    expect(refreshRes).toEqual({ accessToken: "at-2" });
    expect((refreshRes as any).refreshToken).toBeUndefined();
    expect((refreshRes as any).transport).toBeUndefined();
  });

  it("forward migration: persists new token BEFORE calling transport-confirm, then switches marker to cookie", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    const callOrder: string[] = [];

    const origSetItem = storage.setItem;
    storage.setItem = vi.fn(async (k: string, v: string) => {
      if (k === storageKey) callOrder.push(`storage:set:${v}`);
      return origSetItem(k, v);
    });

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      callOrder.push(`fetch:${url}:${init?.credentials}`);
      if (url === withVersion(`${API_URL}/api/auth/login`)) {
        return jsonResponse({
          accessToken: "at-login",
          refreshToken: "rt-login",
          mfaRequired: false,
          userId: "u-1",
          transport: {
            mode: "cookie",
            carrier: "body",
            hostUrl: HOST_URL,
            version: 2,
            migration: "none",
          },
        });
      }
      if (url === `${HOST_URL}/api/auth/refresh`) {
        return jsonResponse({
          accessToken: "at-migrated",
          refreshToken: "rt-migrated",
          transport: {
            mode: "cookie",
            carrier: "both",
            hostUrl: HOST_URL,
            version: 2,
            migration: "pending",
          },
        });
      }
      if (url === `${HOST_URL}/api/auth/transport-confirm`) {
        return jsonResponse({
          transport: {
            mode: "cookie",
            carrier: "cookie",
            hostUrl: HOST_URL,
            version: 2,
            migration: "successful",
          },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    const events: unknown[] = [];
    sdk.addEventListener("transport-changed", (e) =>
      events.push((e as CustomEvent).detail)
    );

    await sdk.login("u@acme.com", "Pass!123");
    await vi.waitFor(() =>
      expect(sdk.getTransportState().marker).toBe("cookie")
    );

    // Assert persist-before-confirm ordering
    const persistIdx = callOrder.indexOf("storage:set:rt-migrated");
    const confirmIdx = callOrder.indexOf(
      `fetch:${HOST_URL}/api/auth/transport-confirm:include`
    );
    expect(persistIdx).toBeGreaterThan(-1);
    expect(confirmIdx).toBeGreaterThan(persistIdx);

    expect(sdk.getAccessToken()).toBe("at-migrated");
    expect(sdk.getTransportState().marker).toBe("cookie");
    expect(sdk.getTransportState().hostUrl).toBe(HOST_URL);
    expect(storage.store.get(storageKey)).toBeUndefined();
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it("login resolves while forward migration continues under the cross-tab lock", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    let resolveRefresh!: (response: Response) => void;
    const pendingRefresh = new Promise<Response>((resolve) => {
      resolveRefresh = resolve;
    });

    fetchMock.mockImplementation((url: string) => {
      if (url === withVersion(`${API_URL}/api/auth/login`)) {
        return Promise.resolve(
          jsonResponse({
            accessToken: "at-login",
            refreshToken: "rt-login",
            mfaRequired: false,
            userId: "u-1",
            transport: {
              mode: "cookie",
              carrier: "body",
              hostUrl: HOST_URL,
              version: 2,
              migration: "none",
            },
          })
        );
      }
      if (url === `${HOST_URL}/api/auth/refresh`) return pendingRefresh;
      if (url === `${HOST_URL}/api/auth/transport-confirm`) {
        return Promise.resolve(
          jsonResponse({
            transport: {
              mode: "cookie",
              carrier: "cookie",
              hostUrl: HOST_URL,
              version: 2,
              migration: "successful",
            },
          })
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    const login = await sdk.login("u@acme.com", "Pass!123");
    expect(login.mfaRequired).toBe(false);
    expect(storage.store.get(storageKey)).toBe("rt-login");
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${HOST_URL}/api/auth/refresh`,
        expect.objectContaining({ credentials: "include" })
      )
    );

    resolveRefresh(
      jsonResponse({
        accessToken: "at-migrated",
        refreshToken: "rt-migrated",
        transport: {
          mode: "cookie",
          carrier: "both",
          hostUrl: HOST_URL,
          version: 2,
          migration: "pending",
        },
      })
    );
    await vi.waitFor(() =>
      expect(sdk.getTransportState().marker).toBe("cookie")
    );
    expect(storage.store.has(storageKey)).toBe(false);
    sdk.dispose();
  });

  it("forward migration failure at confirm keeps body marker, keeps token, and sets 6h cooldown", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: "at-login",
          refreshToken: "rt-login",
          mfaRequired: false,
          userId: "u-1",
          transport: {
            mode: "cookie",
            carrier: "body",
            hostUrl: HOST_URL,
            version: 5,
            migration: "none",
          },
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: "at-both",
          refreshToken: "rt-both",
          transport: {
            mode: "cookie",
            carrier: "both",
            hostUrl: HOST_URL,
            version: 5,
            migration: "pending",
          },
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          transport: {
            mode: "cookie",
            carrier: "cookie",
            hostUrl: HOST_URL,
            version: 5,
            migration: "failed",
          },
          reason: "not_current",
        })
      );

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    // Should NOT throw to app
    await sdk.login("u@acme.com", "Pass!123");
    await vi.waitFor(() => expect(warnSpy).toHaveBeenCalled());

    expect(sdk.getTransportState().marker).toBe("body");
    expect(storage.store.get(storageKey)).toBe("rt-both");
    const savedMeta = JSON.parse(storage.store.get(metaKey)!) as TransportMeta;
    expect(savedMeta.failedVersion).toBe(5);
    expect(typeof savedMeta.failedAt).toBe("number");
    expect(warnSpy).toHaveBeenCalled();

    // Next refresh at same version=5 skips forward migration due to cooldown
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        accessToken: "at-next",
        refreshToken: "rt-next",
        transport: {
          mode: "cookie",
          carrier: "body",
          hostUrl: HOST_URL,
          version: 5,
          migration: "none",
        },
      })
    );
    await sdk.refresh();
    // Only 1 extra fetch (refresh on apiUrl), no migration fetch on hostUrl
    expect(fetchMock).toHaveBeenCalledTimes(4);
    sdk.dispose();
  });

  it("reverse migration: cookie -> body persists token before confirm, switches to apiUrl, and fires cookie-clear", async () => {
    const initialMeta: TransportMeta = {
      marker: "cookie",
      hostUrl: HOST_URL,
      version: 2,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };
    const storage = createSpyStorage({
      [metaKey]: JSON.stringify(initialMeta),
    });
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    const callOrder: string[] = [];

    const origSetItem = storage.setItem;
    storage.setItem = vi.fn(async (k: string, v: string) => {
      if (k === storageKey) callOrder.push(`storage:set:${v}`);
      return origSetItem(k, v);
    });

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      callOrder.push(`fetch:${url}:${init?.credentials}`);
      if (url === `${HOST_URL}/api/auth/refresh`) {
        return jsonResponse({
          accessToken: "at-rev",
          refreshToken: "rt-rev",
          transport: {
            mode: "body",
            carrier: "both",
            hostUrl: null,
            version: 3,
            migration: "pending",
          },
        });
      }
      if (url === `${API_URL}/api/auth/transport-confirm`) {
        return jsonResponse({
          transport: {
            mode: "body",
            carrier: "body",
            hostUrl: null,
            version: 3,
            migration: "successful",
          },
        });
      }
      if (url === `${HOST_URL}/api/auth/cookie-clear`) {
        return jsonResponse({ cleared: true });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    // Wait a microtask for fire-and-forget cookie-clear
    await new Promise((r) => setTimeout(r, 10));

    const persistIdx = callOrder.indexOf("storage:set:rt-rev");
    const confirmIdx = callOrder.indexOf(
      `fetch:${API_URL}/api/auth/transport-confirm:omit`
    );
    expect(persistIdx).toBeGreaterThan(-1);
    expect(confirmIdx).toBeGreaterThan(persistIdx);
    expect(callOrder).toContain(
      `fetch:${HOST_URL}/api/auth/cookie-clear:include`
    );
    expect(sdk.getTransportState().marker).toBe("body");
    expect(sdk.getTransportState().hostUrl).toBeNull();
    expect(storage.store.get(storageKey)).toBe("rt-rev");
  });

  it("reverse migration failure preserves the host and retries cookie-clear later", async () => {
    const initialMeta: TransportMeta = {
      marker: "cookie",
      hostUrl: HOST_URL,
      version: 2,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };
    const storage = createSpyStorage({
      [metaKey]: JSON.stringify(initialMeta),
    });
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;

    fetchMock.mockImplementation((url: string) => {
      if (url === `${HOST_URL}/api/auth/refresh`) {
        return Promise.resolve(
          jsonResponse({
            accessToken: "at-rev",
            refreshToken: "rt-rev",
            transport: {
              mode: "body",
              carrier: "both",
              hostUrl: null,
              version: 3,
              migration: "pending",
            },
          })
        );
      }
      if (url === `${API_URL}/api/auth/transport-confirm`) {
        const successful =
          fetchMock.mock.calls.filter(
            (call) => call[0] === `${API_URL}/api/auth/transport-confirm`
          ).length > 1;
        return Promise.resolve(
          jsonResponse({
            transport: {
              mode: "body",
              carrier: "body",
              hostUrl: null,
              version: 3,
              migration: successful ? "successful" : "failed",
            },
            reason: "not_current",
          })
        );
      }
      if (url === `${HOST_URL}/api/auth/cookie-clear`) {
        return Promise.resolve(jsonResponse({ cleared: true }));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    expect(sdk.getTransportState().marker).toBe("cookie");
    expect(sdk.getTransportState().hostUrl).toBe(HOST_URL);
    expect(storage.store.get(storageKey)).toBe("rt-rev");

    await sdk.refresh();
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${HOST_URL}/api/auth/cookie-clear`,
        expect.objectContaining({ credentials: "include" })
      )
    );
    expect(sdk.getTransportState()).toMatchObject({
      marker: "body",
      hostUrl: null,
    });
    sdk.dispose();
  });

  it("login never goes around the page's own server when that can't be reached", async () => {
    const ownServer: TransportMeta = {
      marker: "body",
      hostUrl: window.location.origin,
      version: 0,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage: createSpyStorage({ [metaKey]: JSON.stringify(ownServer) }),
    });
    await sdk.ready;

    for (let attempt = 1; attempt <= 2; attempt++) {
      await expect(sdk.login("u@acme.com", "Pass!123")).rejects.toThrow(
        "Couldn't reach the sign-in server"
      );
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(
        Array(attempt).fill(
          withVersion(`${window.location.origin}/api/auth/login`)
        )
      );
    }
    sdk.dispose();
  });

  it("preferHost login uses custom host with include, and falls back to apiUrl on TypeError", async () => {
    const initialMeta: TransportMeta = {
      marker: "body",
      hostUrl: HOST_URL,
      version: 2,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };
    const storage = createSpyStorage({
      [metaKey]: JSON.stringify(initialMeta),
    });
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;

    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: "at-fallback",
          refreshToken: "rt-fallback",
          mfaRequired: false,
          userId: "u-1",
          transport: {
            mode: "body",
            carrier: "body",
            hostUrl: null,
            version: 3,
            migration: "none",
          },
        })
      );

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    const res = await sdk.login("u@acme.com", "Pass!123");
    expect((res as any).accessToken).toBe("at-fallback");

    expect(fetchMock.mock.calls[0][0]).toBe(
      withVersion(`${HOST_URL}/api/auth/login`)
    );
    expect(fetchMock.mock.calls[0][1].credentials).toBe("include");
    expect(fetchMock.mock.calls[1][0]).toBe(
      withVersion(`${API_URL}/api/auth/login`)
    );
    expect(fetchMock.mock.calls[1][1].credentials).toBe("omit");
    expect(sdk.getTransportState().preferHost).toBe(false);
    sdk.dispose();
  });

  it("logout uses the current cookie host and credentials, then clears local state on failure", async () => {
    const initialMeta: TransportMeta = {
      marker: "cookie",
      hostUrl: HOST_URL,
      version: 2,
      preferHost: true,
      failedAt: null,
      failedVersion: null,
    };
    const storage = createSpyStorage({
      [metaKey]: JSON.stringify(initialMeta),
    });
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockImplementation((url: string) => {
      if (url === `${HOST_URL}/api/auth/refresh`) {
        return Promise.resolve(
          jsonResponse({
            accessToken: "at-cookie",
            transport: {
              mode: "cookie",
              carrier: "cookie",
              hostUrl: HOST_URL,
              version: 2,
              migration: "none",
            },
          })
        );
      }
      if (url === `${HOST_URL}/api/auth/logout`) {
        return Promise.reject(new TypeError("Network unavailable"));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;
    const signedOut = vi.fn();
    sdk.addEventListener("signed-out", signedOut);

    await expect(sdk.logout()).rejects.toThrow("Couldn't reach");

    const logoutCall = fetchMock.mock.calls.find(
      (call) => call[0] === `${HOST_URL}/api/auth/logout`
    );
    expect(logoutCall).toBeDefined();
    expect(logoutCall![1].credentials).toBe("include");
    expect(JSON.parse(logoutCall![1].body)).toEqual({});
    expect(storage.store.has(storageKey)).toBe(false);
    expect(sdk.getAccessToken()).toBeNull();
    expect(signedOut).toHaveBeenCalledTimes(1);
    sdk.dispose();
  });

  it("two tabs run only one migration under Web Locks", async () => {
    const storage = createSpyStorage();
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;

    // Serialize navigator.locks.request
    let lockChain = Promise.resolve();
    const origNavigator = global.navigator;
    Object.defineProperty(global, "navigator", {
      value: {
        ...origNavigator,
        locks: {
          request: vi.fn((_name: string, cb: () => Promise<unknown>) => {
            const next = lockChain.then(() => cb());
            lockChain = next.then(
              () => {},
              () => {}
            );
            return next;
          }),
        },
      },
      configurable: true,
    });

    try {
      fetchMock.mockImplementation(async (url: string) => {
        if (url === `${HOST_URL}/api/auth/refresh`) {
          return jsonResponse({
            accessToken: "at-m",
            refreshToken: "rt-m",
            transport: {
              mode: "cookie",
              carrier: "both",
              hostUrl: HOST_URL,
              version: 2,
              migration: "pending",
            },
          });
        }
        if (url === `${HOST_URL}/api/auth/transport-confirm`) {
          return jsonResponse({
            transport: {
              mode: "cookie",
              carrier: "cookie",
              hostUrl: HOST_URL,
              version: 2,
              migration: "successful",
            },
          });
        }
        throw new Error(`Unexpected: ${url}`);
      });

      const tabA = new SentinelAuth({
        apiUrl: API_URL,
        publishableKey: API_KEY,
        storage,
      });
      const tabB = new SentinelAuth({
        apiUrl: API_URL,
        publishableKey: API_KEY,
        storage,
      });
      await Promise.all([tabA.ready, tabB.ready]);

      const transport = {
        mode: "cookie" as const,
        carrier: "body" as const,
        hostUrl: HOST_URL,
        version: 2,
        migration: "none" as const,
      };

      await Promise.all([
        (tabA as any).sessionManager.reconcile({
          transport,
          refreshToken: "rt-1",
        }),
        (tabB as any).sessionManager.reconcile({
          transport,
          refreshToken: "rt-1",
        }),
      ]);

      await vi.waitFor(() =>
        expect(
          fetchMock.mock.calls.filter(
            (call) => call[0] === `${HOST_URL}/api/auth/transport-confirm`
          )
        ).toHaveLength(1)
      );
      const confirmCalls = fetchMock.mock.calls.filter(
        (c) => c[0] === `${HOST_URL}/api/auth/transport-confirm`
      );
      expect(confirmCalls).toHaveLength(1);
    } finally {
      Object.defineProperty(global, "navigator", {
        value: origNavigator,
        configurable: true,
      });
    }
  });

  it("handles remaining reconcile rows (cookie/body/cookie anomaly, body/body/cookie, unknown combo)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = createSpyStorage({
      [metaKey]: JSON.stringify({
        marker: "cookie",
        hostUrl: HOST_URL,
        version: 1,
        preferHost: true,
        failedAt: null,
        failedVersion: null,
      }),
    });
    const fetchMock = global.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(jsonResponse({ cleared: true }));

    const sdk = new SentinelAuth({
      apiUrl: API_URL,
      publishableKey: API_KEY,
      storage,
    });
    await sdk.ready;

    // Anomaly: mode=cookie, carrier=body, marker=cookie -> sets marker body, stores token
    await (sdk as any).sessionManager.reconcile({
      transport: {
        mode: "cookie",
        carrier: "body",
        hostUrl: HOST_URL,
        version: 2,
        migration: "none",
      },
      refreshToken: "rt-anom",
    });
    expect(sdk.getTransportState().marker).toBe("body");
    expect(storage.store.get(storageKey)).toBe("rt-anom");

    // Unknown combo -> console.warn once
    await (sdk as any).sessionManager.reconcile({
      transport: {
        mode: "body",
        carrier: "cookie",
        hostUrl: null,
        version: 2,
        migration: "none",
      },
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
