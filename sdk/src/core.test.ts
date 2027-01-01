// @vitest-environment node
/**
 * The core as it runs in React Native 0.83: `window` is the global object, and
 * EventTarget, CustomEvent, AbortSignal.timeout, BroadcastChannel and
 * localStorage don't exist.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { SentinelAuthCore as Core } from "./core.js";

const API_URL = "https://api.sentinel.local";
const KEY = "pk_core_tests";
let SentinelAuthCore: typeof Core;

beforeAll(async () => {
  vi.stubGlobal("window", globalThis);
  for (const name of [
    "EventTarget",
    "Event",
    "CustomEvent",
    "BroadcastChannel",
    "localStorage",
  ]) {
    vi.stubGlobal(name, undefined);
  }
  vi.stubGlobal("AbortSignal", { timeout: undefined });
  ({ SentinelAuthCore } = await import("./core.js"));
});
afterAll(() => vi.unstubAllGlobals());

const b64url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const accessToken = (n = 1, secondsLeft = 900) =>
  `${b64url({ alg: "RS256" })}.${b64url({
    sub: "user-1",
    email: "zoë@example.com",
    tenantId: "t1",
    isVerified: true,
    n,
    exp: Math.floor(Date.now() / 1000) + secondsLeft,
  })}.sig`;

const transport = {
  mode: "body",
  carrier: "body",
  hostUrl: null,
  version: 1,
  migration: "none",
};
const tokens = (n: number) => ({
  accessToken: accessToken(n),
  refreshToken: `refresh-${n}`,
  transport,
});
const answer = (data: unknown, status = 200) =>
  ({
    ok: status < 400,
    status,
    json: async () =>
      status < 400
        ? { success: true, data }
        : { success: false, error: { code: "REFUSED", message: "No" } },
  }) as Response;

function memory() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => void store.set(k, v),
    removeItem: async (k: string) => void store.delete(k),
  };
}

const fetchMock = vi.fn<typeof fetch>();
let storage: ReturnType<typeof memory>;
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  storage = memory();
});
afterEach(() => vi.useRealTimers());

const start = (retryLostRefresh = false) =>
  new SentinelAuthCore(
    { apiUrl: API_URL, publishableKey: KEY, storage },
    {
      getDeviceId: async () => "device-1",
      headers: { "X-SentinelAuth-App": "com.example.game" },
      retryLostRefresh,
    }
  );
const signIn = async (sdk: Core) => {
  fetchMock.mockResolvedValueOnce(
    answer({ mfaRequired: false, userId: "user-1", ...tokens(1) })
  );
  await sdk.login("zoë@example.com", "password");
};
const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    path: String(url).replace(API_URL, ""),
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
    headers: init?.headers as Record<string, string>,
  }));

describe("a session without a browser", () => {
  it("signs in with the device's id and the extra headers", async () => {
    const sdk = start();
    await signIn(sdk);

    const [login] = requests();
    expect(login.path).toMatch(/^\/api\/auth\/login\?sdk=/);
    expect(login.body.fingerprint).toBe("device-1");
    expect(login.headers["X-SentinelAuth-App"]).toBe("com.example.game");
    expect(sdk.getUser()?.email).toBe("zoë@example.com");
  });

  it("is still there after a restart", async () => {
    await signIn(start());
    fetchMock.mockResolvedValueOnce(answer(tokens(2)));

    const restarted = start();
    await restarted.ready;

    expect(requests()[1]).toMatchObject({
      path: "/api/auth/refresh",
      body: { refreshToken: "refresh-1" },
    });
    expect(restarted.isAuthenticated()).toBe(true);
    expect([...storage.store.values()]).toContain("refresh-2");
  });

  it("tells listeners, until they unsubscribe", async () => {
    const sdk = start();
    const seen: (string | undefined)[] = [];
    const signedOut = vi.fn();
    const off = sdk.onAuthChange(({ user }) => seen.push(user?.id));
    sdk.addEventListener("signed-out", signedOut);

    await signIn(sdk);
    fetchMock.mockResolvedValueOnce(answer({ message: "bye" }));
    await sdk.logout();
    off();
    await signIn(sdk);

    expect(seen).toEqual(["user-1", undefined]);
    expect(signedOut).toHaveBeenCalled();
  });

  it("keeps the session after deleteAccount() is refused, not after it worked", async () => {
    const sdk = start();
    await signIn(sdk);
    fetchMock.mockResolvedValueOnce(answer(null, 400));
    await expect(sdk.deleteAccount(undefined, {})).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(sdk.isAuthenticated()).toBe(true);

    fetchMock.mockResolvedValueOnce(answer({ message: "deleted" }));
    await sdk.deleteAccount(undefined, { password: "password" });

    expect(requests().at(-1)).toMatchObject({
      path: "/api/auth/delete-account",
      body: { password: "password" },
    });
    expect(sdk.isAuthenticated()).toBe(false);
    expect([...storage.store.values()]).not.toContain("refresh-1");
  });
});

describe("password and sessions", () => {
  it("calls the API as the signed-in user", async () => {
    const sdk = start();
    await signIn(sdk);
    const session = { id: "s1", current: true, device: "Chrome on macOS" };
    for (const data of [
      { message: "changed" },
      { sessions: [session] },
      { message: "ended" },
      { ended: 2 },
    ]) {
      fetchMock.mockResolvedValueOnce(answer(data));
    }
    const change = { password: "old", newPassword: "new" };

    await sdk.changePassword(undefined, change);
    expect(await sdk.getSessions()).toEqual([session]);
    await sdk.endSession(undefined, "s2");
    expect(await sdk.endOtherSessions()).toEqual({ ended: 2 });

    expect(requests().slice(-4)).toMatchObject([
      { path: "/api/auth/change-password", body: change },
      { path: "/api/auth/sessions" },
      { path: "/api/auth/sessions/end", body: { sessionId: "s2" } },
      { path: "/api/auth/sessions/end-others" },
    ]);
    expect(sdk.isAuthenticated()).toBe(true);
  });

  it("needs someone who is signed in", async () => {
    await expect(start().getSessions()).rejects.toThrow();
  });
});

describe("starting offline", () => {
  it("knows that a stored session still has to be checked", async () => {
    await signIn(start());
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));

    const sdk = start();
    await sdk.ready;
    expect(sdk.isAuthenticated()).toBe(false);
    expect(await sdk.hasUncheckedSession()).toBe(true);

    fetchMock.mockResolvedValueOnce(answer(tokens(2)));
    await sdk.refresh();
    expect(sdk.isAuthenticated()).toBe(true);
    expect(await sdk.hasUncheckedSession()).toBe(false);
  });

  it("isn't confused with being signed out", async () => {
    const sdk = start();
    await sdk.ready;
    expect(await sdk.hasUncheckedSession()).toBe(false);
  });

  it("is over when the server refuses the session", async () => {
    await signIn(start());
    fetchMock.mockResolvedValueOnce(answer(null, 401));

    const sdk = start();
    await sdk.ready;
    expect(await sdk.hasUncheckedSession()).toBe(false);
  });
});

describe("a lost answer to a refresh", () => {
  const refreshes = () =>
    requests().filter((r) => r.path === "/api/auth/refresh");
  /** Never answers, and fails once the request is given up. */
  const silence = (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) =>
      init!.signal!.addEventListener("abort", () => reject(new Error("abort")))
    );

  // The server gives the same new token again for 10 seconds. After that it
  // takes the old one for stolen and ends the session.
  it("is asked for again well within the server's 10 seconds", async () => {
    await signIn(start());
    vi.useFakeTimers();
    const from = Date.now();
    let secondAt = Infinity;
    fetchMock.mockImplementationOnce(silence);
    fetchMock.mockImplementationOnce(async () => {
      secondAt = Date.now() - from;
      return answer(tokens(2));
    });

    const sdk = start(true);
    await vi.advanceTimersByTimeAsync(9_000);
    await sdk.ready;

    expect(sdk.isAuthenticated()).toBe(true);
    expect(secondAt).toBeLessThanOrEqual(7_000);
    expect(refreshes().map((r) => r.body.refreshToken)).toEqual([
      "refresh-1",
      "refresh-1",
    ]);
  });

  it("is asked for again once, not more", async () => {
    await signIn(start());
    vi.useFakeTimers();
    fetchMock.mockRejectedValue(new TypeError("Network request failed"));

    const sdk = start(true);
    await vi.advanceTimersByTimeAsync(60_000);
    await sdk.ready;

    expect(refreshes()).toHaveLength(2);
    expect(await sdk.hasUncheckedSession()).toBe(true);
  });

  it("is something else than a refusal", async () => {
    await signIn(start());
    fetchMock.mockResolvedValue(answer(null, 401));
    await start(true).ready;
    expect(refreshes()).toHaveLength(1);
  });

  it("isn't asked for again where that wasn't wanted", async () => {
    await signIn(start());
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await start().ready;
    expect(refreshes()).toHaveLength(1);
  });

  it("ends a request after 30 seconds without AbortSignal.timeout", async () => {
    const sdk = start();
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(silence);
    const failed = expect(sdk.forgotPassword("a@b.co")).rejects.toThrow(
      "Couldn't reach the sign-in server"
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
  });
});
