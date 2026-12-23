// The bot check on sign-ups (Cloudflare Turnstile): ours, and the one a
// customer can turn on for their own app. Cloudflare is played by a stub.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { and, eq } from "drizzle-orm";
import app from "../index.js";
import { env } from "../config/env.js";
import { adminDb } from "../db/index.js";
import { riskLogs, tenants, users } from "../db/schema/index.js";
import { redis } from "../lib/redis.js";
import { hashPassword } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const OWNER = "bot-check@sentineltest.com";
const NEW_OWNER = "bot-check-new@sentineltest.com";
const OWNERS = [OWNER, NEW_OWNER];
const ORIGIN = "https://app.bot-check.test";
const PASSWORD = "SecurePassword!123";
const SITE_KEY = "0x4AAAAAAABbCcDdEeFfGgHh";
const SECRET = "0x4AAAAAAABbCcDdEeFfGgHhIiJjKkLlMm";
const GOOD = "good-token";

let appId: string;
let publishable: string;
let secretKey: string;
let session: string;

/** What Cloudflare was asked, and what it does next. */
let asked: { secret: string; response: string }[] = [];
let cloudflare: "up" | "down" | "erroring";

const realFetch = globalThis.fetch;
function stubCloudflare() {
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith("https://challenges.cloudflare.com/")) {
        return realFetch(input, init);
      }
      if (cloudflare === "down") throw new TypeError("fetch failed");
      if (cloudflare === "erroring")
        return new Response("oops", { status: 502 });
      const body = JSON.parse(String(init?.body));
      asked.push(body);
      const codes =
        body.secret !== SECRET
          ? ["invalid-input-secret"]
          : body.response === "used-token"
            ? ["timeout-or-duplicate"]
            : body.response !== GOOD
              ? ["invalid-input-response"]
              : [];
      return Response.json({
        success: codes.length === 0,
        "error-codes": codes,
      });
    }
  );
}

async function send(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown
) {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json()) as any };
}

const browser = () => ({
  Authorization: `Bearer ${publishable}`,
  Origin: ORIGIN,
});
const server = () => ({ Authorization: `Bearer ${secretKey}` });
const dashboard = () => ({ Cookie: `dashboard_session=${session}` });

const signUp = (email: string, extra: object = {}, headers = browser()) =>
  send("POST", "/api/auth/register", headers as Record<string, string>, {
    email,
    password: PASSWORD,
    ...extra,
  });
const customerSignUp = (extra: object = {}) =>
  send(
    "POST",
    "/tenants/register",
    {},
    {
      name: "New Co",
      adminEmail: NEW_OWNER,
      password: PASSWORD,
      ...extra,
    }
  );
const saveSettings = (body: unknown) =>
  send("PUT", "/dashboard/bot-check", dashboard(), body);

const userExists = async (email: string) =>
  (
    await adminDb
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, appId), eq(users.email, email)))
  ).length === 1;

const auditEntries = (eventType: string) =>
  adminDb
    .select()
    .from(riskLogs)
    .where(
      and(eq(riskLogs.tenantId, appId), eq(riskLogs.eventType, eventType))
    );

beforeAll(async () => {
  await cleanupTenants(OWNERS);
  const seeded = await seedTenant({ adminEmail: OWNER });
  appId = seeded.tenant.id;
  publishable = seeded.publishableKey;
  secretKey = seeded.rawSecret;
  await adminDb
    .update(tenants)
    .set({ passwordHash: await hashPassword(PASSWORD), isVerified: true })
    .where(eq(tenants.id, appId));
  const login = await app.fetch(
    new Request("http://localhost/dashboard/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminEmail: OWNER, password: PASSWORD }),
    })
  );
  session = /dashboard_session=([^;]+)/.exec(
    login.headers.get("set-cookie") ?? ""
  )![1];
});

afterAll(async () => {
  vi.unstubAllGlobals();
  env.TURNSTILE_SITE_KEY = undefined;
  env.TURNSTILE_SECRET_KEY = undefined;
  await cleanupTenants(OWNERS);
});

beforeEach(async () => {
  asked = [];
  cloudflare = "up";
  stubCloudflare();
  env.TURNSTILE_SITE_KEY = undefined;
  env.TURNSTILE_SECRET_KEY = undefined;
  await redis.flushdb();
  await adminDb.delete(users).where(eq(users.tenantId, appId));
  await adminDb.delete(riskLogs).where(eq(riskLogs.tenantId, appId));
  await adminDb
    .update(tenants)
    .set({
      botCheckEnabled: false,
      turnstileSiteKey: null,
      turnstileSecretEncrypted: null,
    })
    .where(eq(tenants.id, appId));
});

describe("a customer's bot check settings", () => {
  it("are off at first", async () => {
    const { body } = await send("GET", "/dashboard/bot-check", dashboard());
    expect(body.data).toMatchObject({
      enabled: false,
      siteKey: null,
      hasSecretKey: false,
    });
  });

  it("save working keys without ever giving the secret back", async () => {
    const { status, body } = await saveSettings({
      enabled: true,
      siteKey: ` ${SITE_KEY} `,
      secretKey: SECRET,
    });
    expect(status).toBe(200);
    expect(body.data).toMatchObject({
      enabled: true,
      siteKey: SITE_KEY,
      hasSecretKey: true,
    });
    const [row] = await adminDb
      .select({ secret: tenants.turnstileSecretEncrypted })
      .from(tenants)
      .where(eq(tenants.id, appId));
    expect(row.secret).not.toContain(SECRET);

    const [entry] = await auditEntries("settings_updated");
    expect(entry.features).toMatchObject({
      bot_check_enabled: { from: false, to: true },
      turnstile_secret_key: "replaced",
    });
    expect(JSON.stringify(entry.features)).not.toContain(SECRET);
  });

  it("refuse a secret key that Cloudflare doesn't know", async () => {
    const { status, body } = await saveSettings({
      siteKey: SITE_KEY,
      secretKey: "0x4AAAAAAAsomebody-elses-key",
    });
    expect(status).toBe(400);
    expect(body.error.message).toMatch(/secret key/i);
    const after = await send("GET", "/dashboard/bot-check", dashboard());
    expect(after.body.data.siteKey).toBeNull();
  });

  it("aren't saved when Cloudflare can't be asked", async () => {
    cloudflare = "down";
    const { status, body } = await saveSettings({
      siteKey: SITE_KEY,
      secretKey: SECRET,
    });
    expect(status).toBe(400);
    expect(body.error.message).toMatch(/couldn't reach cloudflare/i);
  });

  it.each([
    [
      "the two keys swapped or something else pasted",
      { siteKey: "hello", secretKey: SECRET },
    ],
    ["a site key without its secret", { siteKey: SITE_KEY }],
    ["turning it on without keys", { enabled: true }],
  ])("refuse %s", async (_name, update) => {
    expect((await saveSettings(update)).status).toBe(400);
  });

  it("turn off when the keys are removed", async () => {
    await saveSettings({ enabled: true, siteKey: SITE_KEY, secretKey: SECRET });
    const { body } = await saveSettings({ siteKey: null });
    expect(body.data).toMatchObject({
      enabled: false,
      siteKey: null,
      hasSecretKey: false,
    });
  });

  it("need a dashboard login", async () => {
    expect((await send("GET", "/dashboard/bot-check")).status).toBe(401);
  });
});

describe("signing up to an app with the bot check on", () => {
  beforeEach(async () => {
    await saveSettings({ enabled: true, siteKey: SITE_KEY, secretKey: SECRET });
    asked = [];
  });

  it("tells the sign-up form which site key to use", async () => {
    const { body } = await send("GET", "/api/auth/providers", browser());
    expect(body.data.turnstileSiteKey).toBe(SITE_KEY);
    await saveSettings({ enabled: false });
    const off = await send("GET", "/api/auth/providers", browser());
    expect(off.body.data.turnstileSiteKey).toBeNull();
  });

  it("lets a person through", async () => {
    const res = await signUp("person@example.com", { botCheckToken: GOOD });
    expect(res.status).toBe(201);
    expect(asked).toEqual([{ secret: SECRET, response: GOOD }]);
  });

  it.each([
    ["no answer to the check", {}],
    ["a made-up answer", { botCheckToken: "made-up" }],
    ["an answer used before", { botCheckToken: "used-token" }],
  ])("stops a script with %s, and creates nothing", async (_name, extra) => {
    const res = await signUp("victim@example.com", extra);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("BOT_CHECK_FAILED");
    expect(await userExists("victim@example.com")).toBe(false);
  });

  it("doesn't tell a script whether an email has an account", async () => {
    await signUp("person@example.com", { botCheckToken: GOOD });
    await adminDb
      .update(users)
      .set({ isVerified: true })
      .where(eq(users.tenantId, appId));
    expect((await signUp("person@example.com")).status).toBe(403);
    const checked = await signUp("person@example.com", { botCheckToken: GOOD });
    expect(checked.status).toBe(409);
  });

  it("sends a new code without a second check", async () => {
    await signUp("person@example.com", { botCheckToken: GOOD });
    expect((await signUp("person@example.com")).status).toBe(201);
    expect(asked).toHaveLength(1);
  });

  it("trusts the app's own server, which has no browser to check", async () => {
    const res = await signUp("invited@example.com", {}, server() as never);
    expect(res.status).toBe(201);
    expect(asked).toHaveLength(0);
  });

  it.each(["down", "erroring"] as const)(
    "still accepts sign-ups while Cloudflare is %s, and says so once",
    async (state) => {
      cloudflare = state;
      for (const n of [1, 2]) {
        const res = await signUp(`person${n}@example.com`, {
          botCheckToken: GOOD,
        });
        expect(res.status).toBe(201);
      }
      expect(await auditEntries("bot_check_skipped")).toHaveLength(1);
    }
  );

  it("still accepts sign-ups when the secret was replaced at Cloudflare", async () => {
    await saveSettings({ enabled: false });
    vi.stubGlobal("fetch", async () =>
      Response.json({ success: false, "error-codes": ["invalid-input-secret"] })
    );
    await saveSettings({ enabled: true });
    const res = await signUp("person@example.com", { botCheckToken: GOOD });
    expect(res.status).toBe(201);
    const [entry] = await auditEntries("bot_check_skipped");
    expect(entry.features).toEqual({ reason: "secret_key_refused" });
  });

  it("accepts a form whose widget couldn't load because Cloudflare is down", async () => {
    cloudflare = "down";
    expect((await signUp("person@example.com")).status).toBe(201);
  });

  it("refuses an answer that is too long to be real", async () => {
    const res = await signUp("victim@example.com", {
      botCheckToken: "x".repeat(2049),
    });
    expect(res.status).toBe(400);
  });
});

describe("telling the owner about refused sign-ups", () => {
  beforeEach(() =>
    saveSettings({ enabled: true, siteKey: SITE_KEY, secretKey: SECRET })
  );

  it.each([
    ["an SDK too old to answer", "", {}, { reason: "no_answer_old_sdk" }],
    [
      "a form that sent no answer",
      "?sdk=0.4.0",
      {},
      { reason: "no_answer", sdk_version: "0.4.0" },
    ],
    [
      "an answer Cloudflare refused",
      "?sdk=0.4.0",
      { botCheckToken: "made-up" },
      { reason: "not_passed", sdk_version: "0.4.0" },
    ],
  ])("notes %s, once an hour", async (_name, query, extra, features) => {
    for (const n of [1, 2]) {
      const res = await send("POST", `/api/auth/register${query}`, browser(), {
        email: `person${n}@example.com`,
        password: PASSWORD,
        ...extra,
      });
      expect(res.status).toBe(403);
    }
    const entries = await auditEntries("bot_check_refused");
    expect(entries.map((e) => e.features)).toEqual([features]);
  });

  it("notes a second cause within the same hour", async () => {
    await signUp("a@example.com");
    await signUp("b@example.com", { botCheckToken: "made-up" });
    expect(await auditEntries("bot_check_refused")).toHaveLength(2);
  });
});

describe("the SDK versions an app's visitors use", () => {
  const versions = async () => {
    const { body } = await send("GET", "/dashboard/bot-check", dashboard());
    return body.data as {
      sdkVersions: { version: string | null; lastSeenAt: string }[];
      oldSdkSeenAt: string | null;
    };
  };
  const openForm = (query = "", headers: object = browser()) =>
    send("GET", `/api/auth/providers${query}`, headers as never);
  const seen = async () =>
    (await versions()).sdkVersions.map((entry) => entry.version);
  /** Pretends that a version was last used some hours ago. */
  const seenHoursAgo = (version: string, hours: number) =>
    redis.zadd(`sdk-seen:${appId}`, Date.now() - hours * 3_600_000, version);

  it("are unknown until someone opens the app", async () => {
    expect(await versions()).toMatchObject({
      sdkVersions: [],
      oldSdkSeenAt: null,
    });
  });

  it("are noted when a form opens, someone signs in or signs up", async () => {
    await openForm("?sdk=0.4.0");
    await send("POST", "/api/auth/login?sdk=0.4.1", browser(), {
      email: "nobody@example.com",
      password: PASSWORD,
    });
    await signUp("person@example.com");
    expect((await seen()).sort()).toEqual(["0.4.0", "0.4.1", null].sort());
  });

  it.each(["?sdk=%3Cscript%3E", "?sdk=1.2", `?sdk=1.2.3-${"x".repeat(50)}`])(
    "count %s as unknown",
    async (query) => {
      await openForm(query);
      expect(await seen()).toEqual([null]);
    }
  );

  it("leave out the app's own server", async () => {
    await openForm("", server());
    expect(await seen()).toEqual([]);
  });

  it("keep only the ten used last", async () => {
    for (let n = 0; n < 12; n++) await openForm(`?sdk=0.4.${n}`);
    expect(await seen()).toHaveLength(10);
    expect(await seen()).not.toContain("0.4.0");
  });

  it("never stop a sign-in when they can't be stored", async () => {
    const spy = vi.spyOn(redis, "multi").mockImplementation(() => {
      throw new Error("Redis is down");
    });
    const res = await openForm("?sdk=0.4.0");
    spy.mockRestore();
    expect(res.status).toBe(200);
  });

  it.each([
    ["only an old SDK was seen", { unknown: 200 }, true],
    ["an old SDK was used today", { unknown: 3, "0.4.0": 1 }, true],
    ["the app went back to an old SDK", { "0.4.0": 90, unknown: 50 }, true],
    ["the app was updated days ago", { unknown: 50, "0.4.0": 1 }, false],
    ["only a new SDK was seen", { "0.4.0": 1 }, false],
  ])("warn about the check when %s", async (_name, sightings, warned) => {
    for (const [version, hours] of Object.entries(sightings)) {
      await seenHoursAgo(version, hours);
    }
    expect((await versions()).oldSdkSeenAt !== null).toBe(warned);
  });
});

describe("signing up to an app with the bot check off", () => {
  it("works as before, without asking Cloudflare", async () => {
    expect((await signUp("person@example.com")).status).toBe(201);
    expect(asked).toHaveLength(0);
  });
});

describe("signing up to SentinelAuth itself", () => {
  const siteKey = async () =>
    (await send("GET", "/tenants/sign-up-check")).body.data.turnstileSiteKey;

  it("isn't checked until the keys are set on the server", async () => {
    expect(await siteKey()).toBeNull();
    expect((await customerSignUp()).status).toBe(201);
    await cleanupTenants([NEW_OWNER]);
  });

  it("is checked once they are", async () => {
    env.TURNSTILE_SITE_KEY = SITE_KEY;
    env.TURNSTILE_SECRET_KEY = SECRET;
    expect(await siteKey()).toBe(SITE_KEY);

    const refused = await customerSignUp();
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe("BOT_CHECK_FAILED");
    expect((await customerSignUp({ botCheckToken: GOOD })).status).toBe(201);
    // "Resend code" signs up again, without a new answer.
    expect((await customerSignUp()).status).toBe(201);
  });

  it("keeps working while Cloudflare is down", async () => {
    await cleanupTenants([NEW_OWNER]);
    env.TURNSTILE_SITE_KEY = SITE_KEY;
    env.TURNSTILE_SECRET_KEY = SECRET;
    cloudflare = "down";
    expect((await customerSignUp({ botCheckToken: GOOD })).status).toBe(201);
  });
});
