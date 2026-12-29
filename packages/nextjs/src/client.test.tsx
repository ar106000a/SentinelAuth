// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useAuth, useSentinelAuth } from "@sentinelauth/react";
import type { LoginResponse } from "@sentinelauth/sdk";
import { NextRequest, NextResponse } from "next/server";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SentinelAuthProvider } from "./client";
import {
  answer,
  API,
  JWKS_URL,
  refreshToken,
  refusal,
  signingKey,
  stubSettings,
} from "./testing";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

/*
 * The real SDK and React package against the real route. This file plays the
 * browser's cookie jar and the API.
 */
const jar = new Map<string, string>();
const calls: string[] = [];
let serverDown = false;
let key: Awaited<ReturnType<typeof signingKey>>;
let route: typeof import("./route");
let issued: string[];
let apiAnswer: (
  path: string,
  body: Record<string, string>
) => Promise<Response>;

const newTokens = async () => {
  issued.push(await refreshToken());
  return { accessToken: await key.accessToken(), refreshToken: issued.at(-1) };
};

async function browserFetch(input: string | URL, init: RequestInit = {}) {
  const url = new URL(String(input), location.origin);
  const path = url.pathname.replace("/api/auth/", "");
  if (url.href === JWKS_URL) return Response.json(key.jwks);

  if (url.origin === API) {
    const asServer =
      new Headers(init.headers).get("authorization") === "Bearer sk_test";
    calls.push(`${asServer ? "server" : "page"} > api ${path}`);
    return apiAnswer(path, init.body ? JSON.parse(String(init.body)) : {});
  }

  calls.push(`page > server ${path}`);
  if (serverDown) throw new TypeError("Failed to fetch");
  const withCookies = init.credentials !== "omit";
  const headers = new Headers(init.headers);
  headers.set("sec-fetch-site", "same-origin");
  headers.set("origin", location.origin);
  if (withCookies) {
    headers.set("cookie", [...jar].map((pair) => pair.join("=")).join("; "));
  }
  const request = new NextRequest(url, {
    method: init.method,
    headers,
    body: init.body as string,
  });
  const res = await (init.method === "POST" ? route.POST : route.GET)(request);
  if (withCookies) {
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (line.includes("Max-Age=0")) jar.delete(name);
      else jar.set(name, value);
      if (!/httponly/i.test(line)) document.cookie = line;
    }
  }
  return res;
}

let auth: ReturnType<typeof useAuth> & ReturnType<typeof useSentinelAuth>;
function Page() {
  const current = { ...useSentinelAuth(), ...useAuth() };
  useLayoutEffect(() => {
    auth = current;
  });
  return (
    <p>{current.status + (current.user ? ` ${current.user.email}` : "")}</p>
  );
}
const app = () => (
  <SentinelAuthProvider apiUrl={API} publishableKey="pk_test">
    <Page />
  </SentinelAuthProvider>
);
let view: ReturnType<typeof render>;
/** A page load: a new SDK, the same browser. */
function open() {
  cleanup();
  calls.length = 0;
  view = render(app());
}
/** A click on a link: the same SDK. */
function go(path: string) {
  pathname.current = path;
  view.rerender(app());
}
const shows = (text: string) => waitFor(() => screen.getByText(text));
const allThatScriptsCanRead = () =>
  JSON.stringify({ ...localStorage }) +
  JSON.stringify({ ...sessionStorage }) +
  document.cookie;

beforeEach(async () => {
  stubSettings({ NODE_ENV: "development" });
  // jsdom has its own, which Node's Web Crypto doesn't take. Buffer extends the
  // real one.
  vi.stubGlobal("Uint8Array", Object.getPrototypeOf(Buffer));
  key = await signingKey("k1");
  issued = [];
  serverDown = false;
  jar.clear();
  localStorage.clear();
  document.cookie = "sentinel_signed_in=; Max-Age=0; Path=/";
  apiAnswer = async (path) =>
    path === "login" || path === "refresh"
      ? answer({ mfaRequired: false, userId: "u-1", ...(await newTokens()) })
      : answer({ message: "ok" });
  vi.stubGlobal("fetch", browserFetch);
  vi.resetModules();
  route = await import("./route");
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const login = () => act(() => auth.login("ada@example.com", "Pass!123"));

describe("SentinelAuthProvider with the real SDK", () => {
  it("asks nobody anything for a visitor who isn't signed in", async () => {
    open();
    await shows("unauthenticated");
    expect(calls).toEqual([]);
  });

  it("signs in through the app's server and leaves no refresh token in the page", async () => {
    open();
    await shows("unauthenticated");
    const result = await login();
    await shows("authenticated ada@example.com");
    expect(calls).toEqual(["page > server login", "server > api login"]);
    expect(JSON.stringify(result)).not.toContain(issued[0]);
    expect(allThatScriptsCanRead()).not.toContain(issued[0]);
    expect(jar.get("sentinel_session")).toBe(issued[0]);
    expect(await auth.getToken()).toBe(jar.get("sentinel_token"));
  });

  it("finds the session again after a reload, without using up a refresh token", async () => {
    open();
    await shows("unauthenticated");
    await login();
    open();
    await shows("authenticated ada@example.com");
    expect(calls).toEqual(["page > server refresh"]);
    expect(issued).toHaveLength(1);
  });

  it("asks for the second step at the server the sign-in started on", async () => {
    const plain = apiAnswer;
    apiAnswer = (path, body) =>
      path === "login"
        ? Promise.resolve(
            answer({
              mfaRequired: true,
              mfaMethod: "email",
              sessionChallenge: "c-1",
            })
          )
        : plain(path === "mfa/verify" ? "login" : path, body);
    open();
    await shows("unauthenticated");
    const first = (await login()) as LoginResponse & {
      sessionChallenge: string;
    };
    expect(first.mfaRequired).toBe(true);
    await act(() => auth.verifyMfa(first.sessionChallenge, "123456"));
    await shows("authenticated ada@example.com");
    expect(calls).toContain("page > server mfa/verify");
    expect(jar.get("sentinel_session")).toBe(issued[0]);
  });

  it("sends sign-ups and password resets straight to the API", async () => {
    open();
    await shows("unauthenticated");
    await act(() => auth.register("new@example.com", "Pass!123"));
    await act(() => auth.forgotPassword("new@example.com"));
    expect(calls).toEqual([
      "page > api register",
      "page > api forgot-password",
    ]);
  });

  it("signs out, and can sign up afterwards on the same page with the publishable key", async () => {
    open();
    await shows("unauthenticated");
    await login();
    await act(() => auth.signOut());
    await shows("unauthenticated");
    expect(jar.size).toBe(0);
    expect(document.cookie).toBe("");

    calls.length = 0;
    await act(() => auth.register("new@example.com", "Pass!123"));
    expect(calls.at(-1)).toBe("page > api register"); // by its key, not "server"
  });

  it("ends the session in the page when the API ended it", async () => {
    open();
    await shows("unauthenticated");
    await login();
    jar.delete("sentinel_token"); // over
    apiAnswer = async () => refusal(401, "REFRESH_TOKEN_INVALID");
    vi.spyOn(console, "error").mockImplementation(() => {});
    open();
    await shows("unauthenticated");
    expect(jar.size).toBe(0);
  });

  it("notices on the next page that the server's session is gone", async () => {
    open();
    await shows("unauthenticated");
    await login();
    await shows("authenticated ada@example.com");
    go("/settings");
    await act(async () => {});
    expect(auth.status).toBe("authenticated");

    // Ended on another device: the proxy deleted the cookies. A page that
    // trusts isSignedIn and one that asks auth() would send each other visitors
    // forever.
    jar.clear();
    document.cookie = "sentinel_signed_in=; Max-Age=0; Path=/";
    go("/login");
    await shows("unauthenticated");
  });

  it("doesn't go around the app's server when that is down", async () => {
    open();
    await shows("unauthenticated");
    serverDown = true;
    for (let i = 0; i < 2; i++) {
      await expect(auth.login("ada@example.com", "Pass!123")).rejects.toThrow(
        /reach/
      );
    }
    expect(calls).toEqual(["page > server login", "page > server login"]);
    expect(issued).toEqual([]);
  });

  it("keeps no refresh token even if a server sends one", async () => {
    open();
    await shows("unauthenticated");
    const tokens = await newTokens();
    document.cookie = "sentinel_signed_in=1; Path=/";
    route = {
      ...route,
      POST: async () =>
        NextResponse.json({
          success: true,
          data: { mfaRequired: false, userId: "u-1", ...tokens },
        }),
    };
    await login();
    await shows("authenticated ada@example.com");
    expect(allThatScriptsCanRead()).not.toContain(tokens.refreshToken);
  });

  it("deletes a refresh token from before the switch", async () => {
    const { computeStorageKey } =
      await import("../../../sdk/src/session-manager");
    const old = computeStorageKey(API, "pk_test");
    localStorage.setItem(old, "old-refresh-token");
    open();
    await shows("unauthenticated");
    expect(localStorage.getItem(old)).toBeNull();
    expect(calls).toEqual([]);
  });
});
