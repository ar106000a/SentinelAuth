// The sign-in limits as a customer's app meets them: one computer can't use up
// an app's limit, refreshes don't compete with sign-ins, and an app that calls
// the API from its own server isn't blocked for its users' mistakes.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { tenants, users } from "../db/schema/index.js";
import { redis } from "../lib/redis.js";
import { hashPassword } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const APP_EMAIL = "signin-limits@sentineltest.com";
const OTHER_APP_EMAIL = "signin-limits-other@sentineltest.com";
const ORIGIN = "https://app.signin-limits.test";
const USER = "real.user@example.com";
const SECOND_USER = "second.user@example.com";
const PASSWORD = "SecurePassword!123";
const SERVER_IP = "203.0.113.10";
const CLIENT_IP_HEADER = "X-SentinelAuth-Client-IP";

interface TestApp {
  id: string;
  publishable: string;
  secret: string;
}
let testApp: TestApp;
let otherApp: TestApp;

async function createApp(adminEmail: string): Promise<TestApp> {
  const { tenant, rawSecret, publishableKey } = await seedTenant({
    adminEmail,
  });
  const passwordHash = await hashPassword(PASSWORD);
  await adminDb.insert(users).values(
    [USER, SECOND_USER].map((email) => ({
      tenantId: tenant.id,
      email,
      passwordHash,
      isVerified: true,
    }))
  );
  return { id: tenant.id, publishable: publishableKey, secret: rawSecret };
}

/** Headers of a request from a browser, or from a script posing as one. */
const fromBrowser = (ip: string, on = testApp) => ({
  Authorization: `Bearer ${on.publishable}`,
  Origin: ORIGIN,
  "x-forwarded-for": ip,
});

/** Headers of a request from the app's own server. */
const fromServer = (extra: Record<string, string> = {}, on = testApp) => ({
  Authorization: `Bearer ${on.secret}`,
  "x-forwarded-for": SERVER_IP,
  ...extra,
});

async function post(
  path: string,
  headers: Record<string, string>,
  body: unknown
): Promise<Response> {
  return app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );
}

const signIn = (
  headers: Record<string, string>,
  email = USER,
  password = PASSWORD
) => post("/api/auth/login", headers, { email, password });

const refresh = (headers: Record<string, string>) =>
  post("/api/auth/refresh", headers, { refreshToken: "not-a-real-token" });

/** Opens the sign-in page: a request that counts as a sign-in but is cheap. */
const openSignInPage = async (headers: Record<string, string>) =>
  app.fetch(new Request("http://localhost/api/auth/providers", { headers }));

/** Sends `count` requests at once; returns how many got each status. */
async function flood(
  count: number,
  send: (i: number) => Promise<Response>
): Promise<Record<number, number>> {
  const responses = await Promise.all(
    Array.from({ length: count }, (_, i) => send(i))
  );
  const byStatus: Record<number, number> = {};
  for (const { status } of responses) {
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  }
  return byStatus;
}

/** Fails to sign in as `count` different people, one after another. */
async function failSignIns(
  count: number,
  headers: Record<string, string> | ((i: number) => Record<string, string>)
) {
  for (let i = 0; i < count; i++) {
    await signIn(
      typeof headers === "function" ? headers(i) : headers,
      `victim${i}@example.com`,
      "wrong-password"
    );
  }
}

const ipNumber = (i: number) => `198.18.${Math.floor(i / 250)}.${i % 250}`;

beforeAll(async () => {
  process.env.RATE_LIMIT_DISABLED = "false";
  process.env.TRUSTED_PROXY_HOPS = "1";
  await cleanupTenants([APP_EMAIL, OTHER_APP_EMAIL]);
  testApp = await createApp(APP_EMAIL);
  otherApp = await createApp(OTHER_APP_EMAIL);
});

beforeEach(async () => {
  for (const pattern of ["ratelimit:*", "stuffing:*", "block:*"]) {
    const keys = await redis.keys(pattern);
    if (keys.length > 0) await redis.del(...keys);
  }
  await adminDb
    .update(tenants)
    .set({ legacyKeysUntil: null })
    .where(eq(tenants.id, testApp.id));
});

afterAll(async () => {
  delete process.env.RATE_LIMIT_DISABLED;
  await cleanupTenants([APP_EMAIL, OTHER_APP_EMAIL]);
});

describe("an app's sign-in limit", () => {
  it("one computer can't use it up for everyone else", async () => {
    const attacker = await flood(60, () =>
      openSignInPage(fromBrowser("203.0.113.66"))
    );
    expect(attacker[429]).toBeGreaterThan(0);

    const res = await signIn(fromBrowser("198.51.100.1"));
    expect(res.status).toBe(200);
  });

  it("lets 200 people open the sign-in page at the same moment", async () => {
    const result = await flood(200, (i) =>
      openSignInPage(fromBrowser(ipNumber(i)))
    );
    expect(result).toEqual({ 200: 200 });
  });

  it("still stops a flood from very many addresses", async () => {
    const result = await flood(800, (i) =>
      openSignInPage(fromBrowser(ipNumber(i)))
    );
    expect(result[429]).toBeGreaterThan(0);
  });

  it("is not used up by the app's session refreshes", async () => {
    await flood(800, (i) => refresh(fromBrowser(ipNumber(i))));

    const res = await signIn(fromBrowser("198.51.100.1"));
    expect(res.status).toBe(200);
  });

  it("refreshes from one address don't use up its sign-ins, but are limited too", async () => {
    const ip = "198.51.100.2";
    const refreshes = await flood(200, () => refresh(fromBrowser(ip)));
    expect(refreshes[401]).toBeGreaterThan(40);
    expect(refreshes[429]).toBeGreaterThan(0);

    const res = await signIn(fromBrowser(ip));
    expect(res.status).toBe(200);
  });

  it("the rate-limit headers show the limit the caller will hit first", async () => {
    const res = await openSignInPage(fromBrowser("198.51.100.3"));
    expect(res.headers.get("X-RateLimit-Limit")).toBe("40");
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("39");
  });
});

// Each failed sign-in costs a real password check, hence the longer timeout.
describe("blocking after failed sign-ins", { timeout: 20_000 }, () => {
  it("blocks a browser or script after 20 failures", async () => {
    const headers = fromBrowser("203.0.113.67");
    await failSignIns(20, headers);

    const res = await signIn(headers);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(1700);
  });

  it("never blocks the app's own server for its users' failures", async () => {
    await failSignIns(20, fromServer());

    const res = await signIn(fromServer());
    expect(res.status).toBe(200);
  });

  it("doesn't block the server for attacks from browsers behind its address", async () => {
    await failSignIns(20, fromBrowser(SERVER_IP));

    const res = await signIn(fromServer());
    expect(res.status).toBe(200);
  });

  it("blocks only the person attacking when the server passes their address", async () => {
    const attacker = fromServer({ [CLIENT_IP_HEADER]: "192.0.2.50" });
    await failSignIns(20, attacker);

    expect((await signIn(attacker)).status).toBe(429);
    const someoneElse = fromServer({ [CLIENT_IP_HEADER]: "192.0.2.51" });
    expect((await signIn(someoneElse)).status).toBe(200);
  });

  it("ignores that header from a browser, so an attacker can't hide behind it", async () => {
    const ip = "203.0.113.68";
    await failSignIns(20, (i) => ({
      ...fromBrowser(ip),
      [CLIENT_IP_HEADER]: ipNumber(i),
    }));

    const res = await signIn({
      ...fromBrowser(ip),
      [CLIENT_IP_HEADER]: "192.0.2.52",
    });
    expect(res.status).toBe(429);
  });

  it("an app's server can't get an address blocked anywhere else", async () => {
    const ip = "192.0.2.53";
    await failSignIns(20, fromServer({ [CLIENT_IP_HEADER]: ip }));

    expect((await signIn(fromBrowser(ip, otherApp))).status).toBe(200);
    const otherServer = fromServer({ [CLIENT_IP_HEADER]: ip }, otherApp);
    expect((await signIn(otherServer)).status).toBe(200);
  });

  it("doesn't count failures against a header that isn't an address", async () => {
    const headers = fromServer({ [CLIENT_IP_HEADER]: "unknown" });
    await failSignIns(20, headers);

    expect((await signIn(headers)).status).toBe(200);
  });

  it("still blocks while the secret key may be public (old keys in browser code)", async () => {
    await adminDb
      .update(tenants)
      .set({ legacyKeysUntil: new Date(Date.now() + 86_400_000) })
      .where(eq(tenants.id, testApp.id));
    await failSignIns(20, (i) =>
      fromServer({ [CLIENT_IP_HEADER]: ipNumber(i) })
    );

    const res = await signIn(fromServer({ [CLIENT_IP_HEADER]: "192.0.2.54" }));
    expect(res.status).toBe(429);
  });

  it("an attacker can't reset the count by signing in to their own account", async () => {
    const headers = fromBrowser("203.0.113.69");
    await failSignIns(19, headers);
    expect((await signIn(headers)).status).toBe(200);
    await signIn(headers, "victim19@example.com", "wrong-password");

    expect((await signIn(headers)).status).toBe(429);
  });

  it("signing in clears that person's own typos", async () => {
    const headers = fromBrowser("198.51.100.4");
    for (let i = 0; i < 10; i++) {
      await signIn(headers, USER, `typo-${i}`);
    }
    expect((await signIn(headers)).status).toBe(200);
    await failSignIns(15, headers);

    expect((await signIn(headers, SECOND_USER)).status).toBe(200);
  });
});

describe("the limit per address, for an app's own server", () => {
  it("lets the server sign in many people at once", async () => {
    const result = await flood(200, () => openSignInPage(fromServer()));
    expect(result).toEqual({ 200: 200 });
  });

  it("holds each person to the per-address limit when the server passes theirs", async () => {
    const one = fromServer({ [CLIENT_IP_HEADER]: "192.0.2.55" });
    const result = await flood(60, () => openSignInPage(one));
    expect(result[429]).toBeGreaterThan(0);

    const other = fromServer({ [CLIENT_IP_HEADER]: "192.0.2.56" });
    expect((await openSignInPage(other)).status).toBe(200);
  });

  it("limits guesses at a secret key", async () => {
    const result = await flood(800, (i) =>
      openSignInPage({
        Authorization: `Bearer sk_guess${i}`,
        "x-forwarded-for": "203.0.113.70",
      })
    );
    expect(result[200]).toBeUndefined();
    expect(result[429]).toBeGreaterThan(0);
  });

  it("keeps the strict limit while the secret key may be public", async () => {
    await adminDb
      .update(tenants)
      .set({ legacyKeysUntil: new Date(Date.now() + 86_400_000) })
      .where(eq(tenants.id, testApp.id));

    const result = await flood(60, () => openSignInPage(fromServer()));
    expect(result[429]).toBeGreaterThan(0);
  });
});
