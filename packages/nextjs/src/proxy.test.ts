import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answer,
  JWKS_URL,
  refreshToken,
  refusal,
  signingKey,
  SITE,
  stubSettings,
} from "./testing";

const SESSION = "__Host-sentinel_session";
const TOKEN = "__Host-sentinel_token";

let key: Awaited<ReturnType<typeof signingKey>>;
let sentinelProxy: (typeof import("./proxy"))["sentinelProxy"];
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const keys = vi.fn(async () => Response.json(key.jwks));

beforeEach(async () => {
  stubSettings();
  key = await signingKey("k1");
  api.mockReset();
  keys.mockClear();
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) =>
    String(url) === JWKS_URL ? keys() : api(String(url), init)
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
  ({ sentinelProxy } = await import("./proxy"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const visit = (cookies: Record<string, string> = {}) =>
  new NextRequest(`${SITE}/dashboard`, {
    headers: {
      "x-forwarded-for": "203.0.113.7",
      cookie: Object.entries(cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
    },
  });
/** The Cookie header that the page behind the proxy sees. */
const cookieForPage = (res: Response) =>
  res.headers.get("x-middleware-request-cookie") ?? "";

describe("sentinelProxy", () => {
  it("lets visitors without a session pass without asking anyone", async () => {
    const res = await sentinelProxy()(visit());
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(api).not.toHaveBeenCalled();
    expect(keys).not.toHaveBeenCalled();
  });

  it("changes nothing while the token is good", async () => {
    const res = await sentinelProxy()(
      visit({
        [SESSION]: await refreshToken(),
        [TOKEN]: await key.accessToken(),
      })
    );
    expect(api).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(res.headers.get("cache-control")).toBeNull();
  });

  it.each([
    ["is missing", undefined],
    ["is nearly over", 30],
    ["is over", -100],
  ])(
    "renews a token that %s, for the browser and the page",
    async (_, left) => {
      const next = await refreshToken();
      const fresh = await key.accessToken();
      api.mockResolvedValue(answer({ accessToken: fresh, refreshToken: next }));
      const res = await sentinelProxy()(
        visit({
          other: "stays",
          [SESSION]: await refreshToken(),
          ...(left !== undefined && {
            [TOKEN]: await key.accessToken({}, left),
          }),
        })
      );

      const set = res.headers.getSetCookie().join("\n");
      expect(set).toContain(`${SESSION}=${next}`);
      expect(set).toContain(`${TOKEN}=${fresh}`);
      expect(cookieForPage(res)).toContain(`${SESSION}=${next}`);
      expect(cookieForPage(res)).toContain(`${TOKEN}=${fresh}`);
      expect(cookieForPage(res)).toContain("other=stays");
      // Nobody else may get these cookies from a cache.
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      const sent = new Headers(api.mock.calls[0][1].headers);
      expect(sent.get("x-sentinelauth-client-ip")).toBe("203.0.113.7");
    }
  );

  it("takes the cookies away when the session is over", async () => {
    api.mockResolvedValue(refusal(401, "REFRESH_TOKEN_INVALID"));
    const res = await sentinelProxy()(
      visit({ [SESSION]: await refreshToken() })
    );
    expect(res.headers.getSetCookie()).toHaveLength(3);
    // Next.js writes a proxy's cookies anew, and loses a Max-Age of 0.
    for (const line of res.headers.getSetCookie()) {
      expect(line).toContain("Expires=Thu, 01 Jan 1970");
    }
    expect(cookieForPage(res)).not.toContain("sentinel_session");
  });

  it("keeps the session when the API doesn't answer", async () => {
    api.mockRejectedValue(new TypeError("fetch failed"));
    const res = await sentinelProxy()(
      visit({ [SESSION]: await refreshToken() })
    );
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("keeps the site up when a setting is missing or the keys can't be loaded", async () => {
    const cookies = {
      [SESSION]: await refreshToken(),
      [TOKEN]: await key.accessToken(),
    };
    keys.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect((await sentinelProxy()(visit(cookies))).status).toBe(200);
    vi.stubEnv("SENTINEL_SECRET_KEY", "");
    expect((await sentinelProxy()(visit(cookies))).status).toBe(200);
    expect(api).not.toHaveBeenCalled();
  });

  it("tells the app's own function who is signed in", async () => {
    const own = vi.fn();
    const token = await key.accessToken();
    await sentinelProxy(own)(
      visit({ [SESSION]: await refreshToken(), [TOKEN]: token })
    );
    expect(own.mock.calls[0][1].user.email).toBe("ada@example.com");
    await sentinelProxy(own)(visit());
    expect(own.mock.calls[1][1]).toBeNull();
  });

  it("puts new cookies on whatever that function answers", async () => {
    const next = await refreshToken();
    const respond = async () =>
      answer({ accessToken: await key.accessToken(), refreshToken: next });
    api.mockImplementation(respond);
    const old = await refreshToken();
    const elsewhere = new URL("/welcome", SITE);

    // Response.redirect() makes headers that can't be changed.
    for (const redirect of [NextResponse.redirect, Response.redirect]) {
      const res = await sentinelProxy(() => redirect(elsewhere))(
        visit({ [SESSION]: old })
      );
      expect(res.headers.get("location")).toBe(elsewhere.href);
      expect(res.status).toBeGreaterThanOrEqual(302);
      expect(res.headers.getSetCookie().join()).toContain(next);
    }

    // The function's own request changes and ours both reach the page.
    const res = await sentinelProxy((request) => {
      const headers = new Headers(request.headers);
      headers.set("x-locale", "ur");
      return NextResponse.next({ request: { headers } });
    })(visit({ [SESSION]: old }));
    expect(res.headers.get("x-middleware-request-x-locale")).toBe("ur");
    expect(cookieForPage(res)).toContain(next);
  });
});
