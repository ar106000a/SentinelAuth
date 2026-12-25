// The owner page: who may open it, and suspending, closing and exporting a
// customer's account.
import argon2 from "argon2";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { generateSecret } from "otplib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../index.js";
import { env } from "../config/env.js";
import { adminDb } from "../db/index.js";
import {
  riskLogs,
  tenants,
  tenantSessions,
  userIdentities,
  users,
} from "../db/schema/index.js";
import { runDataRetention } from "../services/data-retention.service.js";
import { encryptMfaSecret, sha256 } from "../utils/crypto.js";
import { browserHeaders, cleanupTenants, seedTenant } from "./utils/seed.js";
import { generate } from "./utils/totp.js";

const PASSWORD = "SecurePassword!123";
const DAY = 24 * 60 * 60 * 1000;
const secret = generateSecret();
const emails: string[] = [];
let passwordHash: string;
let owner: Customer;
let customer: Customer;

interface Customer {
  id: string;
  email: string;
  key: string;
  publishableKey: string;
  cookie: string;
}

async function call(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: object
) {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body && JSON.stringify(body),
    })
  );
  const json = (await res.json()) as {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: any;
    error?: { code: string; message: string };
  };
  return { status: res.status, headers: res.headers, ...json };
}

const asOwner = (method: string, path: string, body?: object) =>
  call(method, `/dashboard/owner/${path}`, { Cookie: owner.cookie }, body);
const act = async (action: string, id = customer.id) =>
  asOwner("POST", `accounts/${id}/${action}`, {
    code: await generate({ secret }),
  });
const login = (c: Customer, password = PASSWORD) =>
  call("POST", "/dashboard/login", {}, { adminEmail: c.email, password });
const appRequest = (c: Customer) =>
  call("GET", "/api/auth/providers", { Authorization: `Bearer ${c.key}` });
const row = async (c: Customer) =>
  (await adminDb.select().from(tenants).where(eq(tenants.id, c.id)))[0];

async function newCustomer(isVerified = true): Promise<Customer> {
  const email = `owned-${randomUUID()}@sentineltest.com`;
  emails.push(email);
  const { tenant, rawSecret, publishableKey } = await seedTenant({
    name: "Bakery",
    adminEmail: email,
    isVerified,
  });
  await adminDb
    .update(tenants)
    .set({ passwordHash })
    .where(eq(tenants.id, tenant.id));
  const token = randomUUID();
  await adminDb.insert(tenantSessions).values({
    tenantId: tenant.id,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + DAY),
  });
  return {
    id: tenant.id,
    email,
    key: rawSecret,
    publishableKey,
    cookie: `dashboard_session=${token}`,
  };
}

const setTwoFactor = (on: boolean) =>
  adminDb
    .update(tenants)
    .set({ mfaEnabled: on, mfaSecret: on ? encryptMfaSecret(secret) : null })
    .where(eq(tenants.id, owner.id));

beforeAll(async () => {
  passwordHash = await argon2.hash(PASSWORD);
  owner = await newCustomer();
  env.OWNER_EMAIL = owner.email;
  await setTwoFactor(true);
});

beforeEach(async () => {
  customer = await newCustomer();
});

afterAll(async () => {
  env.OWNER_EMAIL = undefined;
  await cleanupTenants(emails);
});

describe("who may open the owner page", () => {
  const PATHS = [
    ["GET", "overview"],
    ["GET", "accounts"],
    ["POST", "accounts/x/suspend"],
    ["POST", "accounts/x/resume"],
    ["POST", "accounts/x/close"],
    ["POST", "accounts/x/reopen"],
    ["POST", "accounts/x/export"],
  ];

  it("hides every part of it from other customers", async () => {
    for (const [method, path] of PATHS) {
      const res = await call(method, `/dashboard/owner/${path}`, {
        Cookie: customer.cookie,
      });
      expect([path, res.status]).toEqual([path, 404]);
    }
  });

  it("needs someone to be signed in", async () => {
    for (const [method, path] of PATHS) {
      const res = await call(method, `/dashboard/owner/${path}`);
      expect([path, res.status]).toEqual([path, 401]);
    }
  });

  it("opens only while the owner has two-factor on", async () => {
    expect((await asOwner("GET", "overview")).status).toBe(200);
    await setTwoFactor(false);
    try {
      const res = await asOwner("GET", "overview");
      expect(res.status).toBe(403);
      expect(res.error?.code).toBe("OWNER_NEEDS_TWO_FACTOR");
    } finally {
      await setTwoFactor(true);
    }
  });

  it("is open to nobody when no owner is set", async () => {
    env.OWNER_EMAIL = undefined;
    try {
      expect((await asOwner("GET", "overview")).status).toBe(404);
    } finally {
      env.OWNER_EMAIL = owner.email;
    }
  });

  it("tells the dashboard whose menu shows the page", async () => {
    const me = (cookie: string) =>
      call("GET", "/dashboard/me", { Cookie: cookie });
    expect((await me(owner.cookie)).data.isOwner).toBe(true);
    expect((await me(customer.cookie)).data.isOwner).toBe(false);
  });
});

describe("the list of customers", () => {
  const find = async (query: string) =>
    (await asOwner("GET", `accounts?${query}`)).data;

  it("shows a customer with their number of users", async () => {
    await adminDb.insert(users).values(
      ["a@x.com", "b@x.com"].map((email) => ({
        tenantId: customer.id,
        email,
        lastLoginAt: new Date("2026-12-01T10:00:00Z"),
      }))
    );
    const { entries, total } = await find(`search=${customer.email}`);
    expect(total).toBe(1);
    expect(entries[0]).toMatchObject({
      id: customer.id,
      name: "Bakery",
      adminEmail: customer.email,
      isVerified: true,
      userCount: 2,
      lastSignInAt: "2026-12-01T10:00:00.000Z",
      suspendedAt: null,
      closedAt: null,
      deletesAt: null,
      isOwner: false,
    });
    expect(JSON.stringify(entries)).not.toMatch(/hash|secret|private/i);
  });

  it("filters by state", async () => {
    const search = `search=${customer.email}`;
    expect((await find(`${search}&status=suspended`)).total).toBe(0);
    await act("suspend");
    expect((await find(`${search}&status=suspended`)).total).toBe(1);
    expect((await find(`${search}&status=active`)).total).toBe(0);
    await act("close");
    expect((await find(`${search}&status=closed`)).total).toBe(1);
    expect((await find(`${search}&status=suspended`)).total).toBe(0);
    expect((await find(`${search}&status=unverified`)).total).toBe(0);
  });

  it("refuses an unknown state", async () => {
    expect((await asOwner("GET", "accounts?status=x")).status).toBe(400);
  });
});

describe("the authenticator code", () => {
  const ACTIONS = ["suspend", "resume", "close", "reopen", "export"];

  it("is needed for everything that changes or hands out data", async () => {
    for (const action of ACTIONS) {
      const path = `accounts/${customer.id}/${action}`;
      const none = await asOwner("POST", path, {});
      expect([action, none.status]).toEqual([action, 400]);
      const right = await generate({ secret });
      const wrong = right === "000000" ? "000001" : "000000";
      const res = await asOwner("POST", path, { code: wrong });
      expect([action, res.status]).toEqual([action, 401]);
    }
    expect(await row(customer)).toMatchObject({
      suspendedAt: null,
      closedAt: null,
    });
  });

  it("works once", async () => {
    const code = await generate({ secret });
    const path = `accounts/${customer.id}`;
    expect((await asOwner("POST", `${path}/suspend`, { code })).status).toBe(
      200
    );
    const again = await asOwner("POST", `${path}/resume`, { code });
    expect(again.error?.code).toBe("MFA_CODE_USED");
  });
});

describe("suspending", () => {
  it("stops the app and the dashboard until it is undone", async () => {
    expect((await appRequest(customer)).status).toBe(200);
    expect((await act("suspend")).status).toBe(200);

    const refused = await appRequest(customer);
    expect(refused.status).toBe(403);
    expect(refused.error?.code).toBe("APP_SUSPENDED");
    const signIn = await login(customer);
    expect(signIn.status).toBe(403);
    expect(signIn.error?.code).toBe("ACCOUNT_SUSPENDED");
    const open = await call("GET", "/dashboard/me", {
      Cookie: customer.cookie,
    });
    expect(open.status).toBe(401);

    expect((await act("resume")).status).toBe(200);
    expect((await appRequest(customer)).status).toBe(200);
    expect((await login(customer)).status).toBe(200);
  });

  it("lets the app's own page read why", async () => {
    await act("suspend");
    const res = await call(
      "GET",
      "/api/auth/providers",
      await browserHeaders(customer.email)
    );
    expect(res.error?.code).toBe("APP_SUSPENDED");
    expect(res.headers.get("access-control-allow-origin")).toBe(
      "https://app.example.com"
    );
  });

  it("stops sign-in with Google as well", async () => {
    const start = () =>
      app.fetch(
        new Request(
          `http://localhost/oauth/google/start?publishable_key=${customer.publishableKey}&redirect_uri=https://app.example.com&code_challenge=${"a".repeat(43)}`
        )
      );
    expect((await start()).status).toBe(302);
    await act("suspend");
    const res = await start();
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("APP_SUSPENDED");
  });

  it("only says so to someone who knows the password", async () => {
    await act("suspend");
    const res = await login(customer, "Wrong-Password!1");
    expect(res.status).toBe(401);
    expect(res.error?.message).toBe("Invalid email or password.");
  });

  it("also stops a login that waits for its second step", async () => {
    const theirs = generateSecret();
    await adminDb
      .update(tenants)
      .set({ mfaEnabled: true, mfaSecret: encryptMfaSecret(theirs) })
      .where(eq(tenants.id, customer.id));
    const { sessionChallenge } = (await login(customer)).data;
    await act("suspend");
    const res = await call(
      "POST",
      "/dashboard/mfa/verify",
      {},
      { sessionChallenge, code: await generate({ secret: theirs }) }
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("leaves other customers alone", async () => {
    const other = await newCustomer();
    await act("suspend");
    expect((await appRequest(other)).status).toBe(200);
    expect((await login(other)).status).toBe(200);
  });

  it("is written to the customer's audit log, without the owner's address", async () => {
    await act("suspend");
    await act("resume");
    const logs = await adminDb
      .select()
      .from(riskLogs)
      .where(eq(riskLogs.tenantId, customer.id));
    expect(logs.map((l) => l.eventType).sort()).toEqual([
      "tenant_resumed",
      "tenant_suspended",
    ]);
    expect(logs.every((l) => l.ipAddress === null)).toBe(true);
  });
});

describe("closing", () => {
  it("stops the account at once and says when it is deleted", async () => {
    const before = Date.now();
    const res = await act("close");
    expect(res.status).toBe(200);
    const deletesAt = new Date(res.data.deletesAt).getTime();
    expect(deletesAt - before).toBeGreaterThan(14 * DAY - 5000);
    expect(deletesAt - before).toBeLessThan(14 * DAY + 60_000);

    expect((await appRequest(customer)).error?.code).toBe("APP_SUSPENDED");
    expect((await login(customer)).error?.code).toBe("ACCOUNT_CLOSED");
    // Still there, for a change of mind.
    expect((await act("reopen")).status).toBe(200);
    expect((await appRequest(customer)).status).toBe(200);
  });

  it("keeps a suspended account suspended when it is opened again", async () => {
    await act("suspend");
    await act("close");
    await act("reopen");
    expect((await login(customer)).error?.code).toBe("ACCOUNT_SUSPENDED");
  });

  it("deletes the account and its users once the days are over", async () => {
    await adminDb
      .insert(users)
      .values({ tenantId: customer.id, email: "u@x.com", isVerified: true });
    await act("close");
    await runDataRetention();
    expect(await row(customer)).toBeDefined();

    await adminDb
      .update(tenants)
      .set({ closedAt: new Date(Date.now() - 14 * DAY - 1000) })
      .where(eq(tenants.id, customer.id));
    expect((await runDataRetention()).closed_accounts).toBeGreaterThan(0);
    expect(await row(customer)).toBeUndefined();
    const left = await adminDb
      .select()
      .from(users)
      .where(eq(users.tenantId, customer.id));
    expect(left).toEqual([]);
  });

  it("waits until a paid plan is cancelled, so nobody pays for nothing", async () => {
    const setPlan = (planEndsAt: Date | null) =>
      adminDb
        .update(tenants)
        .set({ plan: "pro", paddleStatus: "active", planEndsAt })
        .where(eq(tenants.id, customer.id));
    await setPlan(null);
    const res = await act("close");
    expect(res.status).toBe(409);
    expect(res.error?.code).toBe("PLAN_STILL_PAID");
    await setPlan(new Date(Date.now() + DAY));
    expect((await act("close")).status).toBe(200);
  });
});

describe("what makes no sense is refused", () => {
  it("such as undoing what wasn't done, or doing it twice", async () => {
    expect((await act("resume")).status).toBe(409);
    expect((await act("reopen")).status).toBe(409);
    await act("suspend");
    expect((await act("suspend")).status).toBe(409);
    await act("close");
    expect((await act("close")).status).toBe(409);
    expect((await act("suspend")).status).toBe(409);
  });

  it("the owner's own account can't be suspended or closed", async () => {
    expect((await act("suspend", owner.id)).status).toBe(409);
    expect((await act("close", owner.id)).status).toBe(409);
    expect((await asOwner("GET", "overview")).status).toBe(200);
  });

  it("an account that doesn't exist", async () => {
    expect((await act("suspend", randomUUID())).status).toBe(404);
    expect((await act("suspend", "nonsense")).status).toBe(404);
  });
});

describe("exporting", () => {
  it("gives every user without passwords or secrets", async () => {
    const [ada] = await adminDb
      .insert(users)
      .values([
        {
          tenantId: customer.id,
          email: "ada@x.com",
          isVerified: true,
          passwordHash: "secret-hash",
          mfaEnabled: true,
          mfaSecret: "secret-seed",
          lastLoginIp: "1.2.3.4",
          createdAt: new Date("2026-01-02T00:00:00Z"),
        },
        {
          tenantId: customer.id,
          email: "bob@x.com",
          createdAt: new Date("2026-01-03T00:00:00Z"),
        },
      ])
      .returning();
    await adminDb.insert(userIdentities).values({
      tenantId: customer.id,
      userId: ada.id,
      provider: "google",
      subject: "google-123",
    });
    const res = await act("export");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.data).toMatchObject({ app: "Bakery" });
    expect(res.data.users).toEqual([
      {
        id: ada.id,
        email: "ada@x.com",
        emailVerified: true,
        hasPassword: true,
        twoFactor: true,
        googleId: "google-123",
        createdAt: "2026-01-02T00:00:00.000Z",
        lastSignInAt: null,
      },
      expect.objectContaining({
        email: "bob@x.com",
        emailVerified: false,
        hasPassword: false,
        googleId: null,
      }),
    ]);
    expect(JSON.stringify(res.data)).not.toMatch(/secret-|1\.2\.3\.4/);
    const [log] = await adminDb
      .select({ eventType: riskLogs.eventType })
      .from(riskLogs)
      .where(eq(riskLogs.tenantId, customer.id));
    expect(log.eventType).toBe("tenant_exported");
  });

  it("works for a closed account until it is deleted", async () => {
    await act("close");
    expect((await act("export")).status).toBe(200);
  });
});
