// Sign in with Google: start → Google (stubbed) → callback → one-time code →
// exchange, plus account linking rules and the dashboard settings.
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { createHash, randomBytes } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  riskLogs,
  sessions,
  tenants,
  tenantUsage,
  userIdentities,
  users,
} from "../db/schema/index.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { heardOf, listen } from "./utils/webhooks.js";
import { encryptPrivateKey, hashPassword } from "../utils/crypto.js";
import { exchangeGoogleCode } from "../lib/google-oauth.js";
import { sendGoogleLinkedEmail } from "../services/email.service.js";
import { usageMonth } from "../services/billing.service.js";
import { getRiskScore } from "../services/risk.service.js";
import { env } from "../config/env.js";
import { PLANS } from "../config/plans.js";

vi.mock("../lib/google-oauth.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/google-oauth.js")>();
  return { ...actual, exchangeGoogleCode: vi.fn() };
});
vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendGoogleLinkedEmail: vi.fn().mockResolvedValue(undefined),
}));

const TENANT_EMAIL = "google-signin-test@sentineltest.com";
const TENANT_PASSWORD = "SuperSecure!Password123";
const ORIGIN = "https://app.google-test.com";
const RETURN_URL = `${ORIGIN}/login`;
const CLIENT_ID = "1234567890-abcdefg.apps.googleusercontent.com";
let tenantId: string;
let publishableKey: string;
let sessionCookie: string;

const s256 = (v: string) =>
  createHash("sha256").update(v).digest().toString("base64url");
const mockedExchange = vi.mocked(exchangeGoogleCode);

function profile(
  over: Partial<{
    subject: string;
    email: string;
    emailVerified: boolean;
    hostedDomain: string | null;
  }> = {}
) {
  return {
    subject: over.subject ?? `sub-${randomBytes(6).toString("hex")}`,
    email: over.email ?? `g-${randomBytes(4).toString("hex")}@gmail.com`,
    emailVerified: over.emailVerified ?? true,
    hostedDomain: over.hostedDomain ?? null,
  };
}

async function start(returnUrl = RETURN_URL, key = publishableKey) {
  const verifier = randomBytes(32).toString("base64url");
  const qs = new URLSearchParams({
    publishable_key: key,
    redirect_uri: returnUrl,
    code_challenge: s256(verifier),
  });
  const res = await app.fetch(
    new Request(`http://localhost/oauth/google/start?${qs}`)
  );
  return { res, verifier };
}

async function callback(state: string, extra: Record<string, string> = {}) {
  const qs = new URLSearchParams({ state, code: "google-code", ...extra });
  return app.fetch(
    new Request(`http://localhost/oauth/google/callback?${qs}`, {
      headers: { "x-forwarded-for": "203.0.113.7", "user-agent": "test-agent" },
    })
  );
}

/** Runs start + callback for a Google profile; returns where the app lands. */
async function signInWithGoogle(p: ReturnType<typeof profile>) {
  const { res, verifier } = await start();
  const state = new URL(res.headers.get("location")!).searchParams.get(
    "state"
  )!;
  mockedExchange.mockResolvedValueOnce(p);
  const cb = await callback(state);
  expect(cb.status).toBe(302);
  return { landing: new URL(cb.headers.get("location")!), verifier, state };
}

async function exchange(
  code: string,
  verifier: string,
  userAgent = "test-agent"
) {
  return app.fetch(
    new Request("http://localhost/api/auth/oauth/exchange", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${publishableKey}`,
        Origin: ORIGIN,
        "user-agent": userAgent,
        "x-forwarded-for": "203.0.113.7",
      },
      body: JSON.stringify({ code, codeVerifier: verifier }),
    })
  );
}

async function setGoogle(enabled: boolean, own = true) {
  await adminDb
    .update(tenants)
    .set({
      googleEnabled: enabled,
      googleClientId: own ? CLIENT_ID : null,
      googleClientSecretEncrypted: own
        ? encryptPrivateKey("test-secret")
        : null,
    })
    .where(eq(tenants.id, tenantId));
}

beforeAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
  const seeded = await seedTenant({
    adminEmail: TENANT_EMAIL,
    name: "Google Corp",
  });
  tenantId = seeded.tenant.id;
  publishableKey = seeded.publishableKey;
  await adminDb
    .update(tenants)
    .set({
      passwordHash: await hashPassword(TENANT_PASSWORD),
      settings: {
        ...(seeded.tenant.settings as object),
        allowedOrigins: [ORIGIN],
      } as typeof seeded.tenant.settings,
    })
    .where(eq(tenants.id, tenantId));
  const login = await app.fetch(
    new Request("http://localhost/dashboard/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        adminEmail: TENANT_EMAIL,
        password: TENANT_PASSWORD,
      }),
    })
  );
  sessionCookie = login.headers.get("set-cookie")!.split(";")[0];
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
});

beforeEach(async () => {
  mockedExchange.mockReset();
  vi.mocked(sendGoogleLinkedEmail).mockClear();
  await setGoogle(true);
});

describe("start", () => {
  it("redirects to Google with PKCE, state and nonce", async () => {
    const { res } = await start();
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    expect(loc.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(loc.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/oauth/google/callback"
    );
    expect(loc.searchParams.get("scope")).toBe("openid email profile");
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    expect(loc.searchParams.get("state")).toMatch(/^[\w-]{43}$/);
    expect(loc.searchParams.get("nonce")).toBeTruthy();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses a return URL outside the allowed origins", async () => {
    const { res } = await start("https://evil.example/login");
    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
  });

  it("refuses a secret key or an unknown key", async () => {
    expect((await start(RETURN_URL, "sk_abc")).res.status).toBe(400);
    expect((await start(RETURN_URL, `pk_${"0".repeat(48)}`)).res.status).toBe(
      401
    );
  });

  it("sends the user back with an error when Google sign-in is off", async () => {
    await setGoogle(false);
    const { res } = await start();
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin).toBe(ORIGIN);
    expect(loc.searchParams.get("sentinel_error")).toBe("google_not_enabled");
  });
});

describe("callback and exchange", () => {
  it("creates a verified user without a password and signs them in", async () => {
    await listen(tenantId);
    const p = profile();
    const { landing, verifier } = await signInWithGoogle(p);
    expect(landing.origin + landing.pathname).toBe(RETURN_URL);
    const code = landing.searchParams.get("sentinel_code")!;
    expect(code).toBeTruthy();
    // Google's own verifier, not the app's, went to Google.
    expect(mockedExchange.mock.calls[0][0].codeVerifier).not.toBe(verifier);

    const res = await exchange(code, verifier);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data.mfaRequired).toBe(false);
    expect(body.data.accessToken).toBeTruthy();
    expect(body.data.refreshToken).toBeTruthy();

    const [u] = await adminDb
      .select()
      .from(users)
      .where(eq(users.email, p.email));
    expect(u.passwordHash).toBeNull();
    expect(u.isVerified).toBe(true);
    const [identity] = await adminDb
      .select()
      .from(userIdentities)
      .where(eq(userIdentities.userId, u.id));
    expect(identity.subject).toBe(p.subject);

    const [log] = await adminDb
      .select()
      .from(riskLogs)
      .where(
        and(eq(riskLogs.userId, u.id), eq(riskLogs.eventType, "login_success"))
      );
    expect(log.features?.auth_method).toBe("google");
    expect(await heardOf(u.id)).toMatchObject([
      { type: "user.created", data: { email: p.email, method: "google" } },
      { type: "sign_in.succeeded", data: { codeAsked: false } },
    ]);
  });

  it("signs the same Google account into the same user next time", async () => {
    const p = profile();
    const first = await signInWithGoogle(p);
    await exchange(
      first.landing.searchParams.get("sentinel_code")!,
      first.verifier
    );
    const again = await signInWithGoogle({ ...p, email: "renamed@gmail.com" });
    expect(again.landing.searchParams.get("sentinel_code")).toBeTruthy();
    const found = await adminDb
      .select()
      .from(users)
      .where(eq(users.email, p.email));
    expect(found).toHaveLength(1);
  });

  it("codes and states work once, and only with the right verifier", async () => {
    const { landing, verifier, state } = await signInWithGoogle(profile());
    const code = landing.searchParams.get("sentinel_code")!;

    const wrong = await exchange(code, randomBytes(32).toString("base64url"));
    expect(wrong.status).toBe(401);
    // A failed attempt burns the code too.
    const right = await exchange(code, verifier);
    expect(right.status).toBe(401);
    expect(
      ((await right.json()) as { error: { code: string } }).error.code
    ).toBe("OAUTH_CODE_INVALID");

    mockedExchange.mockResolvedValueOnce(profile());
    expect((await callback(state)).status).toBe(400);
  });

  it("runs the risk check: a risky Google login gets an MFA challenge", async () => {
    vi.mocked(getRiskScore).mockResolvedValueOnce(0.95);
    const { landing, verifier } = await signInWithGoogle(profile());
    const res = await exchange(
      landing.searchParams.get("sentinel_code")!,
      verifier
    );
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data.mfaRequired).toBe(true);
    expect(body.data.mfaMethod).toBe("email");
    expect(body.data.accessToken).toBeUndefined();
  });

  it("asks for a code after several wrong passwords, from a browser it can't recognize", async () => {
    const p = profile();
    const first = await signInWithGoogle(p);
    const signedIn = await exchange(
      first.landing.searchParams.get("sentinel_code")!,
      first.verifier
    );
    const { data } = (await signedIn.json()) as {
      data: { mfaRequired: boolean; userId: string };
    };
    expect(data.mfaRequired).toBe(false);

    await adminDb.insert(riskLogs).values(
      Array.from({ length: 4 }, () => ({
        tenantId,
        userId: data.userId,
        eventType: "login_failed",
        features: { reason: "wrong_password" } as Record<string, unknown>,
      }))
    );
    const again = await signInWithGoogle(p);
    const res = await exchange(
      again.landing.searchParams.get("sentinel_code")!,
      again.verifier
    );
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data.mfaRequired).toBe(true);
    expect(body.data.accessToken).toBeUndefined();
  });

  it("returns the user to the app when they cancel at Google", async () => {
    const { res } = await start();
    const state = new URL(res.headers.get("location")!).searchParams.get(
      "state"
    )!;
    const cb = await callback(state, { error: "access_denied" });
    const loc = new URL(cb.headers.get("location")!);
    expect(loc.searchParams.get("sentinel_error")).toBe("access_denied");
    expect(mockedExchange).not.toHaveBeenCalled();
  });

  it("refuses a Google account whose email isn't verified", async () => {
    const { landing } = await signInWithGoogle(
      profile({ emailVerified: false })
    );
    expect(landing.searchParams.get("sentinel_error")).toBe(
      "email_not_verified"
    );
  });

  it("reports a failed exchange with Google", async () => {
    const { res } = await start();
    const state = new URL(res.headers.get("location")!).searchParams.get(
      "state"
    )!;
    mockedExchange.mockRejectedValueOnce(new Error("bad code"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const cb = await callback(state);
    expect(
      new URL(cb.headers.get("location")!).searchParams.get("sentinel_error")
    ).toBe("google_failed");
  });
});

describe("after the beta, over the plan's limit", () => {
  it("refuses a new Google user but signs an existing one in", async () => {
    const known = profile();
    await signInWithGoogle(known);
    env.BETA_ENDS_AT = new Date(Date.now() - 1000);
    await adminDb
      .update(tenants)
      .set({ limitsStartAt: new Date(Date.now() - 1000) })
      .where(eq(tenants.id, tenantId));
    await adminDb
      .insert(tenantUsage)
      .values({
        tenantId,
        month: usageMonth(),
        activeUsers: PLANS.free.activeUsers,
      })
      .onConflictDoUpdate({
        target: [tenantUsage.tenantId, tenantUsage.month],
        set: { activeUsers: PLANS.free.activeUsers },
      });
    try {
      const { landing: refused } = await signInWithGoogle(profile());
      expect(refused.searchParams.get("sentinel_error")).toBe("signups_paused");
      const { landing: allowed } = await signInWithGoogle(known);
      expect(allowed.searchParams.get("sentinel_code")).toBeTruthy();
    } finally {
      env.BETA_ENDS_AT = undefined;
      await adminDb
        .delete(tenantUsage)
        .where(eq(tenantUsage.tenantId, tenantId));
    }
  });
});

describe("linking to an existing account", () => {
  async function existingUser(email: string, isVerified: boolean) {
    const [u] = await adminDb
      .insert(users)
      .values({
        tenantId,
        email,
        passwordHash: await hashPassword("Existing!Password1"),
        isVerified,
      })
      .returning();
    return u;
  }

  it("links a verified Gmail account, keeps its password and emails the user", async () => {
    const u = await existingUser(
      `linked-${randomBytes(3).toString("hex")}@gmail.com`,
      true
    );
    const { landing } = await signInWithGoogle(profile({ email: u.email }));
    expect(landing.searchParams.get("sentinel_code")).toBeTruthy();
    const [after] = await adminDb
      .select()
      .from(users)
      .where(eq(users.id, u.id));
    expect(after.passwordHash).toBe(u.passwordHash);
    expect(sendGoogleLinkedEmail).toHaveBeenCalledWith(u.email, "Google Corp");
    const [log] = await adminDb
      .select()
      .from(riskLogs)
      .where(
        and(eq(riskLogs.userId, u.id), eq(riskLogs.eventType, "oauth_linked"))
      )
      .orderBy(desc(riskLogs.createdAt));
    expect(log.features?.removed_unverified_password).toBe(false);
  });

  it("takes over an unverified account: removes its password, revokes its sessions", async () => {
    const u = await existingUser(
      `squat-${randomBytes(3).toString("hex")}@gmail.com`,
      false
    );
    const [s] = await adminDb
      .insert(sessions)
      .values({
        tenantId,
        userId: u.id,
        tokenHash: randomBytes(16).toString("hex"),
        expiresAt: new Date(Date.now() + 3_600_000),
      })
      .returning();
    await listen(tenantId);
    await signInWithGoogle(profile({ email: u.email }));
    expect((await heardOf(u.id))[0]).toMatchObject({
      type: "user.created",
      data: { email: u.email, method: "google" },
    });
    const [after] = await adminDb
      .select()
      .from(users)
      .where(eq(users.id, u.id));
    expect(after.passwordHash).toBeNull();
    expect(after.isVerified).toBe(true);
    const [sAfter] = await adminDb
      .select()
      .from(sessions)
      .where(eq(sessions.id, s.id));
    expect(sAfter.isRevoked).toBe(true);
  });

  it("won't link a non-Google address (Google doesn't own the domain)", async () => {
    const u = await existingUser(
      `someone-${randomBytes(3).toString("hex")}@example.org`,
      true
    );
    const { landing } = await signInWithGoogle(profile({ email: u.email }));
    expect(landing.searchParams.get("sentinel_error")).toBe("account_exists");
    const links = await adminDb
      .select()
      .from(userIdentities)
      .where(eq(userIdentities.userId, u.id));
    expect(links).toHaveLength(0);
  });

  it("links a Google Workspace address", async () => {
    const u = await existingUser(
      `staff-${randomBytes(3).toString("hex")}@acme.test`,
      true
    );
    const { landing } = await signInWithGoogle(
      profile({ email: u.email, hostedDomain: "acme.test" })
    );
    expect(landing.searchParams.get("sentinel_code")).toBeTruthy();
  });

  it("password login fails like a wrong password for Google-only users", async () => {
    const p = profile();
    await signInWithGoogle(p);
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${publishableKey}`,
          Origin: ORIGIN,
        },
        body: JSON.stringify({ email: p.email, password: "Anything!123" }),
      })
    );
    expect(res.status).toBe(401);
  });
});

describe("providers and dashboard settings", () => {
  async function providers() {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/providers", {
        headers: { Authorization: `Bearer ${publishableKey}`, Origin: ORIGIN },
      })
    );
    return ((await res.json()) as { data: { google: boolean } }).data;
  }

  async function dashboard(method: "GET" | "PUT", body?: unknown) {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/google-signin", {
        method,
        headers: { "Content-Type": "application/json", Cookie: sessionCookie },
        body: body ? JSON.stringify(body) : undefined,
      })
    );
    return {
      status: res.status,
      json: (await res.json()) as { data: Record<string, unknown> },
    };
  }

  it("tells the SDK whether to show the Google button", async () => {
    expect(await providers()).toMatchObject({ google: true });
    await setGoogle(false);
    expect(await providers()).toMatchObject({ google: false });
  });

  it("stores the tenant's own client, never returning the secret", async () => {
    await setGoogle(false, false);
    const off = await dashboard("PUT", { enabled: true });
    expect(off.status).toBe(400); // no shared client in tests, none of its own

    const saved = await dashboard("PUT", {
      enabled: true,
      clientId: CLIENT_ID,
      clientSecret: "GOCSPX-test-secret",
    });
    expect(saved.status).toBe(200);
    expect(saved.json.data).toMatchObject({
      enabled: true,
      clientId: CLIENT_ID,
      hasClientSecret: true,
      redirectUri: "http://localhost:3000/oauth/google/callback",
    });
    expect(JSON.stringify(saved.json)).not.toContain("GOCSPX");
    const [t] = await adminDb
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    expect(t.googleClientSecretEncrypted).not.toContain("GOCSPX");

    const bad = await dashboard("PUT", {
      clientId: "not-a-client-id",
      clientSecret: "x",
    });
    expect(bad.status).toBe(400);
    const newIdNoSecret = await dashboard("PUT", {
      clientId: "999-zzz.apps.googleusercontent.com",
    });
    expect(newIdNoSecret.status).toBe(400);
  });

  it("needs a dashboard session", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/google-signin")
    );
    expect(res.status).toBe(401);
  });
});

describe("shared SentinelAuth client (umbrella)", () => {
  const SHARED_ID = "5555555555-shared.apps.googleusercontent.com";
  const SHARED_SECRET = "GOCSPX-shared-secret";
  const saved = {
    id: env.GOOGLE_CLIENT_ID,
    secret: env.GOOGLE_CLIENT_SECRET,
  };

  function setShared(on: boolean) {
    env.GOOGLE_CLIENT_ID = on ? SHARED_ID : undefined;
    env.GOOGLE_CLIENT_SECRET = on ? SHARED_SECRET : undefined;
  }

  async function stateOf(res: Response) {
    const loc = new URL(res.headers.get("location")!);
    return { loc, state: loc.searchParams.get("state")! };
  }

  async function dashboard(method: "GET" | "PUT", body?: unknown) {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/google-signin", {
        method,
        headers: { "Content-Type": "application/json", Cookie: sessionCookie },
        body: body ? JSON.stringify(body) : undefined,
      })
    );
    return {
      status: res.status,
      json: (await res.json()) as { data: Record<string, unknown> },
    };
  }

  async function providers() {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/providers", {
        headers: { Authorization: `Bearer ${publishableKey}`, Origin: ORIGIN },
      })
    );
    return ((await res.json()) as { data: { google: boolean } }).data;
  }

  beforeEach(() => setShared(true));
  afterAll(() => {
    env.GOOGLE_CLIENT_ID = saved.id;
    env.GOOGLE_CLIENT_SECRET = saved.secret;
  });

  it("sends a tenant without its own client to Google with the shared client", async () => {
    await setGoogle(true, false);
    const { res } = await start();
    expect(res.status).toBe(302);
    const { loc } = await stateOf(res);
    expect(loc.origin).toBe("https://accounts.google.com");
    expect(loc.searchParams.get("client_id")).toBe(SHARED_ID);
    expect(loc.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/oauth/google/callback"
    );
  });

  it("completes a full sign-in through the shared client", async () => {
    await setGoogle(true, false);
    const p = profile();
    const { landing, verifier } = await signInWithGoogle(p);
    expect(mockedExchange).toHaveBeenCalledTimes(1);
    expect(mockedExchange.mock.calls[0][0].credentials).toEqual({
      clientId: SHARED_ID,
      clientSecret: SHARED_SECRET,
    });
    const code = landing.searchParams.get("sentinel_code")!;
    expect(code).toBeTruthy();
    const res = await exchange(code, verifier);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data.accessToken).toBeTruthy();
    const [u] = await adminDb
      .select()
      .from(users)
      .where(eq(users.email, p.email));
    expect(u.tenantId).toBe(tenantId);
  });

  it("uses the tenant's own client when it has one, even with a shared client", async () => {
    await setGoogle(true, true);
    const { res } = await start();
    const { loc, state } = await stateOf(res);
    expect(loc.searchParams.get("client_id")).toBe(CLIENT_ID);
    mockedExchange.mockResolvedValueOnce(profile());
    await callback(state);
    expect(mockedExchange.mock.calls[0][0].credentials).toEqual({
      clientId: CLIENT_ID,
      clientSecret: "test-secret",
    });
  });

  it("refuses a callback if the client changed after the flow started", async () => {
    await setGoogle(true, false);
    const { res } = await start();
    const { state } = await stateOf(res);
    await setGoogle(true, true); // tenant adds its own client mid-flow
    mockedExchange.mockResolvedValueOnce(profile());
    const cb = await callback(state);
    expect(
      new URL(cb.headers.get("location")!).searchParams.get("sentinel_error")
    ).toBe("google_not_enabled");
    expect(mockedExchange).not.toHaveBeenCalled();
  });

  it("shows the Google button only while some client is available", async () => {
    await setGoogle(true, false);
    expect(await providers()).toMatchObject({ google: true });
    setShared(false);
    expect(await providers()).toMatchObject({ google: false });
    const { res } = await start();
    expect(
      new URL(res.headers.get("location")!).searchParams.get("sentinel_error")
    ).toBe("google_not_enabled");
  });

  it("lets the dashboard turn Google on without a client, and go back to shared", async () => {
    await setGoogle(false, false);
    const got = await dashboard("GET");
    expect(got.json.data).toMatchObject({
      enabled: false,
      clientId: null,
      hasClientSecret: false,
      sharedClientAvailable: true,
    });

    const on = await dashboard("PUT", { enabled: true });
    expect(on.status).toBe(200);
    expect(on.json.data).toMatchObject({ enabled: true, clientId: null });

    const own = await dashboard("PUT", {
      clientId: CLIENT_ID,
      clientSecret: "GOCSPX-own-secret",
    });
    expect(own.json.data).toMatchObject({
      enabled: true,
      clientId: CLIENT_ID,
      hasClientSecret: true,
    });

    const back = await dashboard("PUT", { clientId: null });
    expect(back.status).toBe(200);
    expect(back.json.data).toMatchObject({
      enabled: true,
      clientId: null,
      hasClientSecret: false,
    });
    const [t] = await adminDb
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    expect(t.googleClientSecretEncrypted).toBeNull();
    expect(JSON.stringify(got.json)).not.toContain(SHARED_SECRET);
    expect(JSON.stringify(back.json)).not.toContain(SHARED_SECRET);
  });

  it("refuses removing the tenant's client when no shared client exists", async () => {
    setShared(false);
    await setGoogle(true, true);
    const res = await dashboard("PUT", { clientId: null });
    expect(res.status).toBe(400);
    const [t] = await adminDb
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    expect(t.googleClientId).toBe(CLIENT_ID);
  });
});
