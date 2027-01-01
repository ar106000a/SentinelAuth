import { AppState } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SentinelAuthClient } from "./client.js";
import {
  API_URL,
  KEY,
  phone,
  Refusal,
  server,
  signedIn,
} from "./testing/phone.js";

const LOGIN = "/api/auth/login";
const REFRESH = "/api/auth/refresh";
const start = (config = {}) =>
  new SentinelAuthClient({ apiUrl: API_URL, publishableKey: KEY, ...config });
const signIn = async (client = start()) => {
  await client.login("player@example.com", "password");
  await client.saved();
  return client;
};

let api: ReturnType<typeof server>;
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  api = server({ [LOGIN]: signedIn(1), [REFRESH]: signedIn(2) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Without waiting for the second try after a lost answer. */
async function offlineStart(): Promise<SentinelAuthClient> {
  api.lose(REFRESH);
  vi.useFakeTimers();
  const client = start();
  await vi.advanceTimersByTimeAsync(5_000);
  vi.useRealTimers();
  return client;
}

describe("the app's id", () => {
  it("comes from app.json and goes with every request", async () => {
    await signIn();
    expect(api.to(LOGIN)[0].headers["X-SentinelAuth-App"]).toMatch(
      /^com\.example\.game/
    );
  });

  it("can be given", async () => {
    await signIn(start({ appId: "com.example.other" }));
    expect(api.to(LOGIN)[0].headers["X-SentinelAuth-App"]).toBe(
      "com.example.other"
    );
  });

  it("is asked for when it's nowhere", () => {
    phone.config = null;
    expect(() => start()).toThrow("app.json");
  });
});

it("refuses a secret key: anyone can read what an app contains", () => {
  expect(() => start({ publishableKey: "sk_secret" })).toThrow("pk_");
  expect(() => start({ publishableKey: undefined })).toThrow("pk_");
});

describe("what the phone keeps", () => {
  it("the refresh token, only on this phone and never the access token", async () => {
    await signIn();
    const kept = [...phone.keychain.values()].join();
    expect(kept).toContain("refresh-1");
    expect(kept).not.toContain(signedIn(1).accessToken.split(".")[1]);
    expect(phone.writeOptions).not.toHaveLength(0);
    for (const options of phone.writeOptions) {
      expect(options).toEqual({
        keychainAccessible: "when-unlocked-this-device-only",
      });
    }
  });

  it("the same device id, across sign-outs and restarts", async () => {
    const client = await signIn();
    api.answer("/api/auth/logout", { message: "bye" });
    await client.logout();
    await signIn(client);
    await signIn(start());

    const ids = api.to(LOGIN).map((r) => r.body!.fingerprint);
    expect(ids[0]).toMatch(/^app_[0-9a-f-]{36}$/);
    expect(new Set(ids).size).toBe(1);
  });

  it("nothing about the user after signing out", async () => {
    const client = await signIn();
    api.answer("/api/auth/logout", { message: "bye" });
    await client.logout();
    await client.saved();

    const kept = [...phone.keychain.values()].join();
    expect(kept).not.toContain("refresh");
    expect(kept).not.toContain("player@example.com");
  });

  it("a session in memory when the phone's storage fails", async () => {
    phone.unwritable = true;
    const client = await signIn();
    expect((await client.getSession()).status).toBe("authenticated");
    await client.refresh();
    expect(api.to(REFRESH)[0].body).toEqual({ refreshToken: "refresh-1" });
  });
});

describe("getSession()", () => {
  it("is signed out on a new phone, without asking the server", async () => {
    expect(await start().getSession()).toEqual({
      status: "unauthenticated",
      user: null,
    });
    expect(api.sent).toHaveLength(0);
  });

  it("is signed in after a restart", async () => {
    await signIn();
    expect(await start().getSession()).toMatchObject({
      status: "authenticated",
      user: { id: "user-1" },
    });
  });

  it("is offline when the server can't be reached, with the last user", async () => {
    await signIn();
    const client = await offlineStart();

    expect(await client.getSession()).toMatchObject({
      status: "offline",
      user: { id: "user-1", email: "player@example.com" },
    });
  });

  it("doesn't show the user of another server or app", async () => {
    await signIn();
    const user = [...phone.keychain].find(([, v]) => v.includes("player@"))!;
    phone.keychain.set(user[0], user[1].replace(KEY, "pk_another"));
    const client = await offlineStart();
    expect(await client.getSession()).toEqual({
      status: "offline",
      user: null,
    });
  });

  it("is signed out when the server ended the session", async () => {
    await signIn();
    api.answer(REFRESH, new Refusal(401, "REFRESH_TOKEN_INVALID", "No"));
    const client = start();
    expect((await client.getSession()).status).toBe("unauthenticated");
    await client.saved();
    expect([...phone.keychain.values()].join()).not.toContain("player@");
  });
});

describe("coming back online", () => {
  it("getValidAccessToken() signs in again by itself", async () => {
    await signIn();
    const client = await offlineStart();
    api.answer(REFRESH, signedIn(2));

    expect(await client.getValidAccessToken()).toBe(signedIn(2).accessToken);
    expect((await client.getSession()).status).toBe("authenticated");
  });

  it("gives null, not an error, while still offline", async () => {
    await signIn();
    const client = await offlineStart();
    vi.useFakeTimers();
    const token = client.getValidAccessToken();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await token).toBeNull();
  });

  it("gives null when nobody is signed in, without asking the server", async () => {
    expect(await start().getValidAccessToken()).toBeNull();
    expect(api.sent).toHaveLength(0);
  });
});

describe("storage that can't be read", () => {
  it("is tried again later while the app is in the background", async () => {
    await signIn();
    vi.spyOn(AppState, "currentState", "get").mockReturnValue("background");
    phone.unreadable = true;
    const client = start();
    expect((await client.getSession()).status).toBe("offline");

    phone.unreadable = false;
    vi.spyOn(AppState, "currentState", "get").mockReturnValue("active");
    await client.reconnect();
    expect((await client.getSession()).status).toBe("authenticated");
  });

  it("counts as empty once the app is in front, so the user can sign in", async () => {
    await signIn();
    vi.spyOn(AppState, "currentState", "get").mockReturnValue("active");
    phone.unreadable = true;
    const client = start();
    expect((await client.getSession()).status).toBe("unauthenticated");

    phone.unreadable = false;
    await signIn(client);
    expect((await start().getSession()).status).toBe("authenticated");
  });
});
