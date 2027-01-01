/** Webhooks to customers: which events are written down, and how they go out. */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  riskLogs,
  tenants,
  users,
  webhookDeliveries,
  webhookEndpoints,
} from "../db/schema/index.js";
import { backgroundWorkDone } from "../lib/background.js";
import { postWebhook } from "../lib/webhook-request.js";
import { runDataRetention } from "../services/data-retention.service.js";
import {
  sendOtpEmail,
  sendWebhookOffEmail,
} from "../services/email.service.js";
import { getRiskScore } from "../services/risk.service.js";
import {
  RETRY_DELAYS_SECONDS,
  sendDueWebhooks,
} from "../services/webhook-delivery.service.js";
import { decryptPrivateKey, hashPassword } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { turnOnTwoFactor } from "./utils/two-factor.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
  sendWebhookOffEmail: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../lib/webhook-request.js", async (original) => ({
  ...(await original<typeof import("../lib/webhook-request.js")>()),
  postWebhook: vi.fn(),
}));

const ADMIN = "webhooks@sentineltest.com";
const OTHER_ADMIN = "webhooks-other@sentineltest.com";
const PASSWORD = "Correct-horse-battery-7";
const NEW_PASSWORD = "Plover-quartz-lantern-9";
const HOOK = "https://api.example.com/hooks";
const post = vi.mocked(postWebhook);
const delivered = { ok: true, status: 200, error: null };
const refused = { ok: false, status: 500, error: "It answered 500." };

let tenantId: string;
let ids: string[];
let browser: Record<string, string>;
let mine: Record<string, string>;
let theirs: Record<string, string>;

interface Answer<T> {
  status: number;
  data: T;
  error?: { code: string; message: string };
}
async function call<T = any>(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: object
): Promise<Answer<T> & { cookie: string | null }> {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      ...(body && { body: JSON.stringify(body) }),
    })
  );
  return {
    ...((await res.json()) as Answer<T>),
    status: res.status,
    cookie: res.headers.get("set-cookie")?.split(";")[0] ?? null,
  };
}

beforeAll(async () => {
  await cleanupTenants([ADMIN, OTHER_ADMIN]);
  const passwordHash = await hashPassword(PASSWORD);
  const signedIn = [];
  for (const adminEmail of [ADMIN, OTHER_ADMIN]) {
    const { tenant, publishableKey } = await seedTenant({ adminEmail });
    await adminDb
      .update(tenants)
      .set({ passwordHash, name: "Plover Notes" })
      .where(eq(tenants.id, tenant.id));
    const { cookie } = await call(
      "POST",
      "/dashboard/login",
      {},
      {
        adminEmail,
        password: PASSWORD,
      }
    );
    signedIn.push({ tenant, publishableKey, cookie: { Cookie: cookie! } });
  }
  const [first, second] = signedIn;
  ids = signedIn.map(({ tenant }) => tenant.id);
  tenantId = first.tenant.id;
  mine = first.cookie;
  theirs = second.cookie;
  browser = {
    Authorization: `Bearer ${first.publishableKey}`,
    Origin: "https://app.example.com",
    "x-forwarded-for": "203.0.113.7",
    "User-Agent": "Plover/1.0",
  };
});
afterAll(() => cleanupTenants([ADMIN, OTHER_ADMIN]));
beforeEach(async () => {
  await adminDb
    .delete(webhookEndpoints)
    .where(inArray(webhookEndpoints.tenantId, ids));
  post.mockReset().mockResolvedValue(delivered);
  vi.mocked(sendWebhookOffEmail).mockClear();
});

const ALL = [
  "user.created",
  "user.deleted",
  "user.blocked",
  "user.unblocked",
  "user.frozen",
  "user.password_changed",
  "sign_in.succeeded",
  "sign_in.challenged",
];
interface Created {
  endpoint: { id: string; url: string; events: string[]; enabled: boolean };
  secret: string;
}
const add = (events = ALL, url = HOOK, as = mine) =>
  call<Created>("POST", "/dashboard/webhooks", as, { url, events });
const addId = async (...args: Parameters<typeof add>) =>
  (await add(...args)).data.endpoint.id;

let counter = 0;
async function newUser(isVerified = true) {
  const email = `hooked${++counter}@example.com`;
  const [{ id }] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email,
      passwordHash: await hashPassword(PASSWORD),
      isVerified,
    })
    .returning({ id: users.id });
  return { id, email };
}
const block = (id: string) =>
  call("POST", `/dashboard/users/${id}/block`, mine);

const ofTheseTests = () => inArray(webhookDeliveries.tenantId, ids);
const rows = () =>
  adminDb
    .select()
    .from(webhookDeliveries)
    .where(ofTheseTests())
    .orderBy(webhookDeliveries.createdAt);
const written = async () => (await rows()).map(({ body }) => JSON.parse(body));
const dueNow = () =>
  adminDb
    .update(webhookDeliveries)
    .set({ nextAttemptAt: new Date(Date.now() - 1000) })
    .where(eq(webhookDeliveries.status, "pending"));

describe("adding a webhook", () => {
  it("shows the secret once and keeps it encrypted", async () => {
    const { status, data } = await add(["user.created"]);
    expect(status).toBe(201);
    expect(data.secret).toMatch(/^whsec_/);

    const [row] = await adminDb.select().from(webhookEndpoints);
    expect(row.secretEncrypted).not.toContain(data.secret);
    expect(decryptPrivateKey(row.secretEncrypted)).toBe(data.secret);

    const list = await call("GET", "/dashboard/webhooks", mine);
    expect(list.data.endpoints).toEqual([
      expect.objectContaining({ url: HOOK, events: ["user.created"] }),
    ]);
    expect(JSON.stringify(list.data)).not.toMatch(/secret/i);
    expect(list.data.eventTypes).toEqual(ALL);
  });

  it("refuses a bad address, unknown events and none at all", async () => {
    for (const [events, url] of [
      [["user.created"], "http://api.example.com/hooks"],
      [["user.created"], "https://127.0.0.1/hooks"],
      [["user.exploded"], HOOK],
      [[], HOOK],
    ] as const) {
      expect((await add([...events], url)).status).toBe(400);
    }
    expect(await adminDb.select().from(webhookEndpoints)).toEqual([]);
  });

  it("stops at five per app", async () => {
    const all = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7].map((n) => add(["user.created"], `${HOOK}/${n}`))
    );
    expect(all.filter(({ status }) => status === 201)).toHaveLength(5);
    expect(all.find(({ status }) => status !== 201)?.error?.code).toBe(
      "TOO_MANY_WEBHOOKS"
    );
  });

  it("keeps customers out of each other's", async () => {
    const id = await addId();
    await block((await newUser()).id);
    const [{ id: deliveryId }] = await rows();
    for (const [method, path] of [
      ["PUT", `/dashboard/webhooks/${id}`],
      ["DELETE", `/dashboard/webhooks/${id}`],
      ["POST", `/dashboard/webhooks/${id}/test`],
      ["GET", `/dashboard/webhooks/${id}/deliveries`],
      ["POST", `/dashboard/webhooks/deliveries/${deliveryId}/resend`],
      ["DELETE", "/dashboard/webhooks/not-an-id"],
    ]) {
      const body = method === "PUT" ? { enabled: false } : undefined;
      const res = await call(method, path, theirs, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    expect((await call("GET", "/dashboard/webhooks", {})).status).toBe(401);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("what an app hears about", () => {
  it("a user signs up, confirms, signs in and changes the password", async () => {
    await add();
    const email = `hooked${++counter}@example.com`;
    await call("POST", "/api/auth/register", browser, {
      email,
      password: PASSWORD,
    });
    await backgroundWorkDone();
    expect(await written()).toEqual([]); // nobody yet: it may be a bot

    const code = vi.mocked(sendOtpEmail).mock.calls.at(-1)![1];
    await call("POST", "/api/auth/verify-email", browser, { email, otp: code });
    const signIn = await call("POST", "/api/auth/login", browser, {
      email,
      password: PASSWORD,
    });
    expect(signIn.status, JSON.stringify(signIn.error)).toBe(200);
    const change = await call(
      "POST",
      "/api/auth/change-password",
      { ...browser, "X-User-Token": signIn.data.accessToken },
      { password: PASSWORD, newPassword: NEW_PASSWORD }
    );
    expect(change.status, JSON.stringify(change.error)).toBe(200);

    const [{ id: userId }] = await adminDb
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.email, email)));
    const all = await written();
    expect(all).toHaveLength(3);
    expect(all).toEqual(
      expect.arrayContaining([
        {
          type: "user.created",
          timestamp: expect.stringMatching(/^\d{4}-.*Z$/),
          data: { userId, email, method: "password" },
        },
        {
          type: "sign_in.succeeded",
          timestamp: expect.any(String),
          data: {
            userId,
            riskScore: 0.5,
            codeAsked: false,
            ipAddress: "203.0.113.7",
            userAgent: "Plover/1.0",
          },
        },
        {
          type: "user.password_changed",
          timestamp: expect.any(String),
          data: { userId },
        },
      ])
    );
  });

  it("a sign-in that takes a code: asked for, then finished", async () => {
    await add(["sign_in.challenged", "sign_in.succeeded"]);
    const { id, email } = await newUser();
    const signIn = (body: object) =>
      call("POST", "/api/auth/login", browser, { email, ...body });
    const { data } = await signIn({ password: PASSWORD });
    const { recoveryCodes } = await turnOnTwoFactor(
      { ...browser, "X-User-Token": data.accessToken },
      PASSWORD
    );
    await adminDb.delete(webhookDeliveries).where(ofTheseTests());

    const { sessionChallenge } = (await signIn({ password: PASSWORD })).data;
    expect(await written()).toMatchObject([
      {
        type: "sign_in.challenged",
        data: { userId: id, reason: "two_factor", riskScore: 0.5 },
      },
    ]);
    const done = await call("POST", "/api/auth/mfa/verify", browser, {
      sessionChallenge,
      recoveryCode: recoveryCodes[0],
    });
    expect(done.status, JSON.stringify(done.error)).toBe(200);
    expect((await written())[1]).toMatchObject({
      type: "sign_in.succeeded",
      data: { userId: id, codeAsked: true, riskScore: 0.5 },
    });
  });

  it("a sign-in has no score when the engine was down", async () => {
    await add();
    const { email } = await newUser();
    vi.mocked(getRiskScore).mockImplementationOnce(async (...args) => {
      const onOutcome = args.find((arg) => typeof arg === "function");
      onOutcome?.({ source: "fallback", modelVersion: null });
      return 0.5;
    });
    await call("POST", "/api/auth/login", browser, {
      email,
      password: PASSWORD,
    });
    expect(await written()).toMatchObject([
      { type: "sign_in.succeeded", data: { riskScore: null } },
    ]);
  });

  it("a user resets a forgotten password", async () => {
    await add();
    const { id, email } = await newUser();
    await call("POST", "/api/auth/forgot-password", browser, { email });
    await backgroundWorkDone();
    const otp = vi.mocked(sendOtpEmail).mock.calls.at(-1)![1];
    const reset = await call("POST", "/api/auth/reset-password", browser, {
      email,
      otp,
      newPassword: NEW_PASSWORD,
    });
    expect(reset.status, JSON.stringify(reset.error)).toBe(200);
    expect(await written()).toMatchObject([
      { type: "user.password_changed", data: { userId: id } },
    ]);
  });

  it("a user is blocked, let in again and deleted", async () => {
    await add();
    const { id } = await newUser();
    await block(id);
    await block(id); // already is: no second event
    await call("POST", `/dashboard/users/${id}/unblock`, mine);
    expect((await written()).map(({ type }) => type).sort()).toEqual([
      "user.blocked",
      "user.unblocked",
    ]);

    await call("DELETE", `/dashboard/users/${id}`, mine);
    // What was still to be sent about them is gone with them.
    expect(await written()).toEqual([
      {
        type: "user.deleted",
        timestamp: expect.any(String),
        data: { userId: id },
      },
    ]);
  });

  it("says nothing of a deleted user who never confirmed", async () => {
    await add();
    const { id } = await newUser(false);
    await call("DELETE", `/dashboard/users/${id}`, mine);
    expect(await written()).toEqual([]);
  });

  it("only the events asked for, and none while it is off", async () => {
    const id = await addId(["user.unblocked"]);
    await addId(ALL, HOOK, theirs);
    const user = await newUser();
    await block(user.id);
    expect(await rows()).toEqual([]);

    await call("PUT", `/dashboard/webhooks/${id}`, mine, { enabled: false });
    await call("POST", `/dashboard/users/${user.id}/unblock`, mine);
    expect(await rows()).toEqual([]);
  });
});

describe("sending", () => {
  async function oneEvent() {
    const { data } = await add(["user.blocked"]);
    const user = await newUser();
    await block(user.id);
    return { ...data, user };
  }

  it("sends each event once, with the endpoint's secret", async () => {
    const { secret } = await oneEvent();
    // Two servers at the same moment.
    await Promise.all([sendDueWebhooks(), sendDueWebhooks()]);
    await sendDueWebhooks();

    const [row] = await rows();
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith(HOOK, secret, {
      id: row.id,
      body: row.body,
    });
    expect(row).toMatchObject({
      status: "delivered",
      attempts: 1,
      responseStatus: 200,
      error: null,
      deliveredAt: expect.any(Date),
    });
  });

  it("tries again later and later, then gives up, turns off and tells", async () => {
    const { endpoint } = await oneEvent();
    post.mockResolvedValue(refused);
    for (const delay of RETRY_DELAYS_SECONDS) {
      await sendDueWebhooks();
      const [row] = await rows();
      expect(row).toMatchObject({ status: "pending", responseStatus: 500 });
      const wait = (row.nextAttemptAt.getTime() - Date.now()) / 1000;
      expect(wait).toBeGreaterThan(delay * 0.85);
      expect(wait).toBeLessThan(delay * 1.15);
      const calls = post.mock.calls.length;
      await sendDueWebhooks(); // not due yet
      expect(post).toHaveBeenCalledTimes(calls);
      await dueNow();
    }
    expect(sendWebhookOffEmail).not.toHaveBeenCalled();
    await sendDueWebhooks();

    const [row] = await rows();
    expect(row.status).toBe("failed");
    expect(row.attempts).toBe(RETRY_DELAYS_SECONDS.length + 1);
    const ids = new Set(post.mock.calls.map(([, , { id }]) => id));
    expect(ids).toEqual(new Set([row.id]));
    const [hook] = await adminDb.select().from(webhookEndpoints);
    expect(hook).toMatchObject({ enabled: false });
    expect(hook.turnedOffAt).not.toBeNull();
    expect(sendWebhookOffEmail).toHaveBeenCalledExactlyOnceWith(
      ADMIN,
      "Plover Notes",
      HOOK
    );

    await call("PUT", `/dashboard/webhooks/${endpoint.id}`, mine, {
      enabled: true,
    });
    const [again] = await adminDb.select().from(webhookEndpoints);
    expect(again).toMatchObject({ enabled: true, turnedOffAt: null });
  });

  it("leaves it on when only some events fail", async () => {
    await oneEvent();
    post.mockResolvedValue(refused);
    await adminDb
      .update(webhookDeliveries)
      .set({ attempts: RETRY_DELAYS_SECONDS.length });
    await adminDb.insert(webhookDeliveries).values({
      ...(await rows())[0],
      id: undefined,
      status: "delivered",
      deliveredAt: new Date(),
    });
    await sendDueWebhooks();
    expect((await rows()).map(({ status }) => status).sort()).toEqual([
      "delivered",
      "failed",
    ]);
    const [hook] = await adminDb.select().from(webhookEndpoints);
    expect(hook.enabled).toBe(true);
    expect(sendWebhookOffEmail).not.toHaveBeenCalled();
  });

  it("picks an event up again when a server stopped halfway", async () => {
    await oneEvent();
    post.mockRejectedValueOnce(new Error("the process is gone"));
    await sendDueWebhooks();
    expect((await rows())[0]).toMatchObject({ status: "pending" });
    await sendDueWebhooks(); // it may still be on its way
    expect(post).toHaveBeenCalledTimes(1);
    await dueNow();
    await sendDueWebhooks();
    expect((await rows())[0]).toMatchObject({ status: "delivered" });
  });

  it("doesn't let one slow server hold up the others", async () => {
    await addId(["user.blocked"], `${HOOK}/slow`);
    await addId(["user.blocked"], `${HOOK}/fast`);
    for (let n = 0; n < 8; n++) await block((await newUser()).id);
    let release = () => {};
    const slow = new Promise<void>((done) => (release = done));
    post.mockImplementation(async (url) => {
      if (url.endsWith("/slow")) await slow;
      return delivered;
    });

    const first = sendDueWebhooks();
    await vi.waitFor(async () => {
      await sendDueWebhooks({ wait: false });
      const done = (await rows()).filter((r) => r.status === "delivered");
      expect(done).toHaveLength(8);
    });
    const waiting = post.mock.calls.filter(([url]) => url.endsWith("/slow"));
    expect(waiting.length).toBeLessThanOrEqual(5);
    release();
    await first;
    await backgroundWorkDone();
  });
});

describe("the log of an endpoint", () => {
  it("lists what was sent, and sends one again", async () => {
    const id = await addId(["user.blocked"]);
    await block((await newUser()).id);
    post.mockResolvedValue(refused);
    await sendDueWebhooks();

    const log = () => call("GET", `/dashboard/webhooks/${id}/deliveries`, mine);
    const [entry] = (await log()).data.deliveries;
    expect(entry).toMatchObject({
      eventType: "user.blocked",
      status: "pending",
      attempts: 1,
      responseStatus: 500,
      error: "It answered 500.",
      nextAttemptAt: expect.any(String),
    });
    expect(JSON.parse(entry.body).type).toBe("user.blocked");

    post.mockResolvedValue(delivered);
    const again = await call(
      "POST",
      `/dashboard/webhooks/deliveries/${entry.id}/resend`,
      mine
    );
    expect(again.data.delivery).toMatchObject({
      status: "delivered",
      attempts: 2,
      error: null,
    });
    expect((await log()).data.deliveries).toHaveLength(1);
  });

  it("sends a test event at once, and only once", async () => {
    const id = await addId(["user.blocked"]);
    post.mockResolvedValue(refused);
    const { data } = await call("POST", `/dashboard/webhooks/${id}/test`, mine);
    expect(data.delivery).toMatchObject({
      eventType: "webhook.test",
      status: "failed",
      responseStatus: 500,
    });
    await dueNow();
    await sendDueWebhooks();
    expect(post).toHaveBeenCalledTimes(1);
    const [hook] = await adminDb.select().from(webhookEndpoints);
    expect(hook.enabled).toBe(true);
  });

  it("is kept for 30 days", async () => {
    await addId(["user.blocked"]);
    for (const days of [29, 31]) {
      await block((await newUser()).id);
      await adminDb
        .update(webhookDeliveries)
        .set({ createdAt: new Date(Date.now() - days * 86_400_000) })
        .where(eq(webhookDeliveries.status, "pending"));
      await sendDueWebhooks();
    }
    const result = await runDataRetention();
    expect(result.webhook_deliveries).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it("changes are in the audit log, without the secret", async () => {
    const { data } = await add(["user.blocked"]);
    const path = `/dashboard/webhooks/${data.endpoint.id}`;
    await call("PUT", path, mine, {
      events: ["user.created"],
      url: `${HOOK}/2`,
    });
    await call("DELETE", path, mine);
    expect(await adminDb.select().from(webhookEndpoints)).toEqual([]);

    const log = await adminDb
      .select({ type: riskLogs.eventType, features: riskLogs.features })
      .from(riskLogs)
      .where(eq(riskLogs.tenantId, tenantId));
    for (const type of ["added", "changed", "deleted"]) {
      expect(log.map((entry) => entry.type)).toContain(
        `tenant_webhook_${type}`
      );
    }
    expect(JSON.stringify(log)).not.toContain("whsec_");
  });
});
