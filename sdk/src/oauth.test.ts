// Sign in with Google in the SDK: the redirect to the API, and finishing
// the sign-in on return (code exchange with the PKCE verifier).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SentinelAuth, SentinelAuthError } from "./index.js";

const API_URL = "https://api.example.com";
const originalFetch = global.fetch;

function sdk() {
  return new SentinelAuth({ apiUrl: API_URL, publishableKey: "pk_test" });
}

function setUrl(path: string) {
  window.history.replaceState(null, "", path);
}

async function s256(v: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  return btoa(String.fromCharCode(...new Uint8Array(d)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

describe("Sign in with Google", () => {
  beforeEach(() => {
    global.fetch = vi.fn();
    window.sessionStorage.clear();
    setUrl("/login");
  });
  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("sends the browser to the API with the key, return URL and a PKCE challenge", async () => {
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      origin: "http://localhost:3000",
      pathname: "/login",
      assign,
    } as Location);

    await sdk().signInWithGoogle();

    const url = new URL(assign.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(`${API_URL}/oauth/google/start`);
    expect(url.searchParams.get("publishable_key")).toBe("pk_test");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/login"
    );
    const verifier = window.sessionStorage.getItem("sentinel_oauth_verifier")!;
    expect(verifier).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get("code_challenge")).toBe(await s256(verifier));
  });

  it("exchanges the returned code once, removes it from the URL and stores the session", async () => {
    window.sessionStorage.setItem("sentinel_oauth_verifier", "v".repeat(43));
    setUrl("/login?next=%2Fapp&sentinel_code=abc123");
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({
        success: true,
        data: {
          accessToken: "at",
          refreshToken: "rt",
          mfaRequired: false,
          userId: "u",
        },
      }),
    });
    const auth = sdk();
    expect(auth.hasOAuthCallback()).toBe(true);

    const [a, b] = await Promise.all([
      auth.handleOAuthCallback(),
      auth.handleOAuthCallback(),
    ]);

    expect(a).toEqual({ accessToken: "at", mfaRequired: false, userId: "u" });
    expect(b).toBe(a);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(url).toBe(`${API_URL}/api/auth/oauth/exchange`);
    expect(JSON.parse(init.body)).toMatchObject({
      code: "abc123",
      codeVerifier: "v".repeat(43),
    });
    expect(window.location.search).toBe("?next=%2Fapp");
    expect(window.sessionStorage.getItem("sentinel_oauth_verifier")).toBeNull();
    expect(auth.getAccessToken()).toBe("at");
  });

  it("turns a returned error into a readable SentinelAuthError", async () => {
    setUrl("/login?sentinel_error=account_exists");
    const err = await sdk()
      .handleOAuthCallback()
      .catch((e) => e);
    expect(err).toBeInstanceOf(SentinelAuthError);
    expect(err.code).toBe("account_exists");
    expect(err.message).toMatch(/Sign in with your password/);
    expect(window.location.search).toBe("");
  });

  it("refuses to finish in a tab that didn't start the sign-in", async () => {
    setUrl("/login?sentinel_code=abc123");
    const err = await sdk()
      .handleOAuthCallback()
      .catch((e) => e);
    expect(err.code).toBe("OAUTH_VERIFIER_MISSING");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("does nothing on a normal page", async () => {
    const auth = sdk();
    expect(auth.hasOAuthCallback()).toBe(false);
    expect(await auth.handleOAuthCallback()).toBeNull();
  });
});
