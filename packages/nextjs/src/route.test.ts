import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answer,
  API,
  JWKS_URL,
  refreshToken,
  refusal,
  signingKey,
  SITE,
  stubSettings,
} from "./testing";

const SESSION = "__Host-sentinel_session";
const TOKEN = "__Host-sentinel_token";
const HINT = "sentinel_signed_in";

let key: Awaited<ReturnType<typeof signingKey>>;
let route: typeof import("./route");
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(async () => {
  stubSettings();
  key = await signingKey("k1");
  api.mockReset();
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) =>
    String(url) === JWKS_URL ? Response.json(key.jwks) : api(String(url), init)
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
  route = await import("./route");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Sent {
  body?: unknown;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
}

/** As the SDK sends it from a page on the site. */
function request(method: "GET" | "POST", path: string, sent: Sent = {}) {
  const cookie = Object.entries(sent.cookies ?? {})
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return new NextRequest(`${SITE}/api/auth/${path}`, {
    method,
    headers: {
      authorization: "Bearer pk_test",
      host: "app.test",
      "user-agent": "Browser/1",
      "x-forwarded-for": "6.6.6.6, 203.0.113.7",
      "sec-fetch-site": "same-origin",
      ...(method === "POST" && {
        origin: SITE,
        "content-type": "application/json",
      }),
      ...(cookie && { cookie }),
      ...sent.headers,
    },
    ...(method === "POST" && { body: JSON.stringify(sent.body ?? {}) }),
  });
}
const post = (path: string, sent?: Sent) =>
  route.POST(request("POST", path, sent));

const sentToApi = (call = 0) => {
  const [url, init] = api.mock.calls[call];
  return { url, headers: new Headers(init.headers), body: init.body };
};
const setCookies = (res: Response) =>
  Object.fromEntries(
    res.headers.getSetCookie().map((line) => {
      const [pair, ...attributes] = line.split("; ");
      const at = pair.indexOf("=");
      return [
        pair.slice(0, at),
        { value: pair.slice(at + 1), attributes: attributes.join("; ") },
      ];
    })
  );

describe("signing in", () => {
  it.each(["login", "oauth/exchange", "mfa/verify", "mfa/recover/finish"])(
    "keeps the tokens of %s in cookies and gives the page no refresh token",
    async (path) => {
      const accessToken = await key.accessToken();
      const refresh = await refreshToken();
      api.mockResolvedValue(
        answer({
          mfaRequired: false,
          userId: "u-1",
          accessToken,
          refreshToken: refresh,
        })
      );

      const res = await post(path, { body: { email: "ada@example.com" } });
      const text = await res.text();
      expect(res.status).toBe(200);
      expect(text).not.toContain(refresh);
      expect(JSON.parse(text).data).toEqual({
        mfaRequired: false,
        userId: "u-1",
        accessToken,
        transport: {
          mode: "cookie",
          carrier: "cookie",
          hostUrl: SITE,
          version: 0,
          migration: "none",
        },
      });

      const cookies = setCookies(res);
      expect(cookies[SESSION].value).toBe(refresh);
      expect(cookies[TOKEN].value).toBe(accessToken);
      expect(cookies[HINT].value).toBe("1");
      for (const name of [SESSION, TOKEN]) {
        expect(cookies[name].attributes).toMatch(/Path=\//);
        expect(cookies[name].attributes).toMatch(/Secure/);
        expect(cookies[name].attributes).toMatch(/HttpOnly/);
        expect(cookies[name].attributes).toMatch(/SameSite=lax/i);
        expect(cookies[name].attributes).not.toMatch(/Domain/);
        expect(`${name}=${cookies[name].value}`.length).toBeLessThan(4096);
      }
      expect(cookies[SESSION].attributes).toContain(`Max-Age=${7 * 24 * 3600}`);
      expect(cookies[TOKEN].attributes).toContain("Max-Age=900");
      expect(cookies[HINT].attributes).not.toMatch(/HttpOnly/);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  );

  it("speaks to the API as the app's server, for the visitor", async () => {
    api.mockResolvedValue(refusal(401, "AUTHENTICATION_ERROR"));
    await post("login?sdk=0.5.0", {
      body: { email: "a@b.c", password: "x", fingerprint: "fp" },
      headers: { "x-request-id": "r-1" },
      cookies: { other: "cookie" },
    });

    const { url, headers, body } = sentToApi();
    expect(url).toBe(`${API}/api/auth/login?sdk=0.5.0`);
    expect(headers.get("authorization")).toBe("Bearer sk_test");
    expect(headers.get("x-sentinelauth-client-ip")).toBe("203.0.113.7");
    expect(headers.get("user-agent")).toBe("Browser/1");
    expect(headers.get("x-request-id")).toBe("r-1");
    expect(headers.has("cookie")).toBe(false);
    expect(headers.has("origin")).toBe(false);
    expect(JSON.parse(String(body)).fingerprint).toBe("fp");
  });

  it("passes on a refusal as it is, without cookies", async () => {
    api.mockResolvedValue(
      refusal(401, "AUTHENTICATION_ERROR", "Wrong password")
    );
    const res = await post("login");
    expect(res.status).toBe(401);
    expect((await res.json()).error.message).toBe("Wrong password");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("sets nothing while a second step is open", async () => {
    api.mockResolvedValue(answer({ mfaRequired: true, sessionChallenge: "c" }));
    const res = await post("login");
    expect((await res.json()).data.sessionChallenge).toBe("c");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("notices a JWKS address of another app before it sets a cookie", async () => {
    const stranger = await signingKey("k9");
    api.mockResolvedValue(
      answer({
        accessToken: await stranger.accessToken(),
        refreshToken: await refreshToken(),
      })
    );
    const res = await post("login");
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toContain("SENTINEL_JWKS_URL");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("names the JWKS address when there are no keys at it", async () => {
    vi.stubEnv("SENTINEL_JWKS_URL", `${API}/tenants/typo/jwks.json`);
    api.mockImplementation(async (url) =>
      url.includes("typo")
        ? new Response("Not found", { status: 404 })
        : answer({
            accessToken: await key.accessToken(),
            refreshToken: await refreshToken(),
          })
    );
    const res = await post("login");
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toContain("SENTINEL_JWKS_URL");
  });

  it("doesn't sign in when the visitor's address isn't set up", async () => {
    vi.stubEnv("SENTINEL_VISITOR_IP", "");
    const res = await post("login");
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toContain("SENTINEL_VISITOR_IP");
    expect(api).not.toHaveBeenCalled();
  });

  it("leaves out Secure and the prefix in development, where Safari needs it", async () => {
    vi.stubEnv("NODE_ENV", "development");
    api.mockResolvedValue(
      answer({
        accessToken: await key.accessToken(),
        refreshToken: await refreshToken(),
      })
    );
    const cookies = setCookies(await post("login"));
    expect(Object.keys(cookies)).toEqual([
      "sentinel_session",
      "sentinel_token",
      HINT,
    ]);
    expect(cookies.sentinel_session.attributes).not.toMatch(/Secure/);
    expect(cookies.sentinel_session.attributes).toMatch(/HttpOnly/);
  });
});

describe("what gets through", () => {
  it("refuses other sites, whichever header shows it", async () => {
    for (const headers of <Record<string, string>[]>[
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      { "sec-fetch-site": "none" },
      { "sec-fetch-site": "", origin: "https://evil.test" },
      { "sec-fetch-site": "", origin: "" },
      { "sec-fetch-site": "", origin: "null" },
    ]) {
      const res = await post("login", { headers });
      expect(res.status).toBe(403);
    }
    expect(api).not.toHaveBeenCalled();
  });

  it("goes by Origin in browsers without Sec-Fetch-Site, also behind a proxy", async () => {
    api.mockImplementation(async () => refusal(401, "AUTHENTICATION_ERROR"));
    expect(
      (await post("login", { headers: { "sec-fetch-site": "" } })).status
    ).toBe(401);
    const proxied = {
      "sec-fetch-site": "",
      host: "10.0.0.5:3000",
      "x-forwarded-host": "app.test",
    };
    expect((await post("login", { headers: proxied })).status).toBe(401);
  });

  it("takes JSON only", async () => {
    const res = await post("login", {
      headers: { "content-type": "text/plain" },
    });
    expect(res.status).toBe(415);
    expect(api).not.toHaveBeenCalled();
  });

  it("knows its paths and forwards nothing else", async () => {
    for (const path of [
      "unknown",
      "transport-confirm",
      "cookie-clear",
      "../../dashboard/keys",
      "login/x",
      "constructor",
      "mfa/status",
    ]) {
      expect((await post(path)).status).toBe(404);
    }
    for (const path of ["login", "refresh", "logout"]) {
      expect((await route.GET(request("GET", path))).status).toBe(404);
    }
    expect(api).not.toHaveBeenCalled();
  });

  it("never sends a sign-up with the secret key, so the bot check stays on", async () => {
    api.mockResolvedValue(answer({ message: "sent" }, 201));
    const res = await post("register", {
      body: { email: "a@b.c", botCheckToken: "t" },
    });
    expect(res.status).toBe(201);
    const { headers } = sentToApi();
    expect(headers.get("authorization")).toBe("Bearer pk_test");
    expect(headers.get("origin")).toBe(SITE);
    expect(headers.has("x-sentinelauth-client-ip")).toBe(false);
  });

  it("passes on two-factor settings with the user's token", async () => {
    api.mockImplementation(async () => answer({ mfaEnabled: false }));
    await route.GET(
      request("GET", "mfa/status", { headers: { "x-user-token": "at" } })
    );
    expect(sentToApi().headers.get("x-user-token")).toBe("at");
    await post("mfa/setup", {
      headers: { "x-user-token": "at" },
      body: { password: "x" },
    });
    expect(sentToApi(1).url).toBe(`${API}/api/auth/mfa/setup`);
    expect(sentToApi(1).headers.get("x-user-token")).toBe("at");
  });

  it.each([
    ["POST", "change-password"],
    ["GET", "sessions"],
    ["POST", "sessions/end"],
    ["POST", "sessions/end-others"],
  ])("passes on %s %s with the user's token", async (method, path) => {
    api.mockImplementation(async () => answer({ ok: true }));
    const headers = { "x-user-token": "at" };
    const res =
      method === "GET"
        ? await route.GET(request("GET", path, { headers }))
        : await post(path, { headers, body: {} });
    expect(res.status).toBe(200);
    expect(sentToApi().url).toBe(`${API}/api/auth/${path}`);
    expect(sentToApi().headers.get("x-user-token")).toBe("at");
  });

  it("forgets the access token when the API refuses it, so that the next refresh asks", async () => {
    api.mockResolvedValue(refusal(401, "AUTHENTICATION_ERROR"));
    const res = await route.GET(
      request("GET", "mfa/status", { headers: { "x-user-token": "at" } })
    );
    const cookies = setCookies(res);
    expect(Object.keys(cookies)).toEqual([TOKEN]);
    expect(cookies[TOKEN].attributes).toContain("Max-Age=0");
  });

  it("answers in JSON when the API can't be reached or sends something else", async () => {
    api.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect((await post("login")).status).toBe(502);
    api.mockResolvedValueOnce(new Response("<html>", { status: 503 }));
    const res = await post("login");
    expect(res.status).toBe(502);
    expect((await res.json()).success).toBe(false);
  });

  it("passes on when to try again", async () => {
    api.mockResolvedValue(
      Response.json(
        { success: false, error: { code: "RATE_LIMITED", message: "wait" } },
        { status: 429, headers: { "retry-after": "30" } }
      )
    );
    const res = await post("login");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
  });
});

describe("refresh", () => {
  it("gives back the token in the cookie while it is good for a minute", async () => {
    const token = await key.accessToken({}, 90);
    const res = await post("refresh", {
      cookies: { [SESSION]: await refreshToken(), [TOKEN]: token },
    });
    expect((await res.json()).data.accessToken).toBe(token);
    expect(api).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it.each([
    ["nearly over", 30],
    ["over", -100],
  ])("renews a token that is %s", async (_name, secondsLeft) => {
    const [old, next, fresh] = [
      await refreshToken(),
      await refreshToken(),
      await key.accessToken(),
    ];
    api.mockResolvedValue(
      answer({ accessToken: fresh, refreshToken: next, transport: {} })
    );
    const res = await post("refresh", {
      cookies: {
        [SESSION]: old,
        [TOKEN]: await key.accessToken({}, secondsLeft),
      },
    });
    const text = await res.text();
    expect(JSON.parse(text).data.accessToken).toBe(fresh);
    expect(text).not.toContain(next);
    expect(JSON.parse(String(sentToApi().body))).toEqual({ refreshToken: old });
    expect(setCookies(res)[SESSION].value).toBe(next);
    expect(setCookies(res)[TOKEN].value).toBe(fresh);
  });

  it("renews once for several requests at the same time", async () => {
    const [old, next, fresh] = [
      await refreshToken(),
      await refreshToken(),
      await key.accessToken(),
    ];
    api.mockImplementation(async () => {
      await new Promise((done) => setTimeout(done, 20));
      return answer({ accessToken: fresh, refreshToken: next });
    });
    const all = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        post("refresh", { cookies: { [SESSION]: old } })
      )
    );
    expect(api).toHaveBeenCalledTimes(1);
    for (const res of all) expect(setCookies(res)[SESSION].value).toBe(next);
  });

  it("only takes the refresh token from the cookie", async () => {
    const res = await post("refresh", {
      body: { refreshToken: "from-the-page" },
    });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("REFRESH_TOKEN_MISSING");
    expect(api).not.toHaveBeenCalled();
  });

  it("ends the session when the API says that it is over", async () => {
    api.mockResolvedValue(refusal(401, "REFRESH_TOKEN_INVALID"));
    const res = await post("refresh", {
      cookies: { [SESSION]: await refreshToken() },
    });
    expect(res.status).toBe(401);
    const cookies = setCookies(res);
    expect(Object.keys(cookies).sort()).toEqual([SESSION, TOKEN, HINT].sort());
    for (const { attributes } of Object.values(cookies)) {
      expect(attributes).toContain("Max-Age=0");
    }
    // Browsers ignore a deletion of a __Host- cookie without these.
    expect(cookies[SESSION].attributes).toMatch(
      /Path=\/.*Secure|Secure.*Path=\//
    );
  });

  it.each([
    [
      "a wrong secret key",
      () => refusal(401, "AUTHENTICATION_ERROR", "Invalid API key"),
    ],
    ["an error", () => refusal(500, "INTERNAL_ERROR")],
    ["too many requests", () => refusal(429, "RATE_LIMITED")],
  ])("signs nobody out because of %s", async (_name, apiAnswer) => {
    api.mockResolvedValue(apiAnswer());
    const res = await post("refresh", {
      cookies: { [SESSION]: await refreshToken() },
    });
    expect([401, 403]).not.toContain(res.status);
    expect(res.ok).toBe(false);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("sign-out", () => {
  it("ends the session at the API and in the browser", async () => {
    const refresh = await refreshToken();
    api.mockResolvedValue(answer({ message: "Logged out successfully!" }));
    const res = await post("logout", {
      cookies: { [SESSION]: refresh },
      headers: { "x-user-token": "at" },
    });
    expect(JSON.parse(String(sentToApi().body))).toEqual({
      refreshToken: refresh,
    });
    expect(sentToApi().headers.get("x-user-token")).toBe("at");
    expect(Object.keys(setCookies(res))).toHaveLength(3);
  });

  it("deletes the cookies also when the API can't be reached", async () => {
    api.mockRejectedValue(new TypeError("fetch failed"));
    const res = await post("logout", {
      cookies: { [SESSION]: await refreshToken() },
    });
    expect(Object.keys(setCookies(res))).toHaveLength(3);
  });

  it("is done at once when there is no session", async () => {
    const res = await post("logout");
    expect(res.status).toBe(200);
    expect(api).not.toHaveBeenCalled();
  });
});
