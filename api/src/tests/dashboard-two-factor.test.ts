// Two-factor for customers' own dashboard logins, what customers can do for a
// user who lost everything, and what we can do for a customer who did.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import argon2 from "argon2";
import { randomUUID } from "crypto";
import { and, eq, isNull } from "drizzle-orm";
import { generateSecret } from "otplib";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  otpTokens,
  recoveryCodes,
  riskLogs,
  sessions,
  tenants,
  tenantSessions,
  users,
} from "../db/schema/index.js";
import { backgroundWorkDone } from "../lib/background.js";
import {
  finishCustomerReset,
  requestCustomerReset,
  unfreezeCustomer,
} from "../services/customer-recovery.service.js";
import { sendOtpEmail, sendSecurityNotice } from "../services/email.service.js";
import { encryptMfaSecret } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { generate } from "./utils/totp.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const PASSWORD = "SecurePassword!123";
const emails: string[] = [];
let passwordHash: string;

interface Customer {
  id: string;
  email: string;
  key: string;
  cookie: string;
  secret: string;
  codes: string[];
}

async function call(
  method: string,
  path: string,
  body?: object,
  headers: Record<string, string> = {}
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
  const cookie = /dashboard_session=([0-9a-f]+)/.exec(
    res.headers.get("set-cookie") ?? ""
  )?.[0];
  return { status: res.status, headers: res.headers, cookie, ...json };
}
const post = (path: string, body: object, cookie?: string) =>
  call("POST", `/dashboard/${path}`, body, cookie ? { Cookie: cookie } : {});
const get = (path: string, cookie: string) =>
  call("GET", `/dashboard/${path}`, undefined, { Cookie: cookie });

const login = (c: Customer, password = PASSWORD) =>
  post("login", { adminEmail: c.email, password });
async function challenge(c: Customer, password = PASSWORD): Promise<string> {
  const res = await login(c, password);
  expect(res.status).toBe(200);
  expect(res.data.mfaRequired).toBe(true);
  expect(res.cookie).toBeUndefined();
  return res.data.sessionChallenge;
}
const appCode = (secret: string) => generate({ secret });

async function newCustomer(): Promise<Customer> {
  const email = `customer-${randomUUID()}@sentineltest.com`;
  emails.push(email);
  const { tenant, rawSecret } = await seedTenant({ adminEmail: email });
  await adminDb
    .update(tenants)
    .set({ passwordHash })
    .where(eq(tenants.id, tenant.id));
  const customer = {
    id: tenant.id,
    email,
    key: rawSecret,
    cookie: "",
    secret: "",
    codes: [],
  };
  customer.cookie = (await login(customer)).cookie!;
  return customer;
}

async function enrolled(): Promise<Customer> {
  const c = await newCustomer();
  const setup = await post("mfa/setup", { password: PASSWORD }, c.cookie);
  expect(setup.status).toBe(200);
  const { setupToken, secret } = setup.data;
  const confirmed = await post(
    "mfa/confirm",
    { setupToken, code: await appCode(secret) },
    c.cookie
  );
  expect((await post("mfa/enable", { setupToken }, c.cookie)).status).toBe(200);
  c.secret = secret;
  c.codes = confirmed.data.recoveryCodes;
  return c;
}

const row = async (c: Customer) =>
  (await adminDb.select().from(tenants).where(eq(tenants.id, c.id)))[0];
const events = async (c: Customer) =>
  (
    await adminDb
      .select({ type: riskLogs.eventType })
      .from(riskLogs)
      .where(and(eq(riskLogs.tenantId, c.id), isNull(riskLogs.userId)))
  ).map((r) => r.type);
async function notices(email: string) {
  await backgroundWorkDone();
  return vi
    .mocked(sendSecurityNotice)
    .mock.calls.filter(([to]) => to === email)
    .map(([, notice]) => notice);
}
async function openLastLink(email: string) {
  const link = (await notices(email)).filter((n) => n.link).at(-1)!.link!;
  return post("security-link", { token: new URL(link).hash.slice(1) });
}
async function resetPassword(c: Customer, newPassword: string) {
  await call("POST", "/tenants/forgot-password", { adminEmail: c.email });
  await backgroundWorkDone();
  const otp = vi
    .mocked(sendOtpEmail)
    .mock.calls.filter(([to]) => to === c.email)
    .at(-1)![1];
  return call("POST", "/tenants/reset-password", {
    adminEmail: c.email,
    otp,
    newPassword,
  });
}
async function replacePhone(c: Customer, recoveryCode: string) {
  const start = await post("mfa/recover", {
    sessionChallenge: await challenge(c),
    recoveryCode,
  });
  expect(start.status).toBe(200);
  const { setupToken, secret } = start.data;
  const confirmed = await post("mfa/recover/confirm", {
    setupToken,
    code: await appCode(secret),
  });
  expect(confirmed.status).toBe(200);
  return { setupToken, secret, codes: confirmed.data.recoveryCodes };
}

beforeAll(async () => {
  passwordHash = await argon2.hash(PASSWORD, { memoryCost: 1024, timeCost: 2 });
});
afterAll(() => cleanupTenants(emails));

describe("the dashboard login with two-factor", () => {
  it("gives no session before the second step", async () => {
    const c = await enrolled();
    const sessionChallenge = await challenge(c);
    expect(
      (await post("mfa/verify", { sessionChallenge, code: "000000" })).status
    ).toBe(401);
    const done = await post("mfa/verify", {
      sessionChallenge,
      code: await appCode(c.secret),
    });
    expect(done.status).toBe(200);
    expect((await get("me", done.cookie!)).status).toBe(200);
    // Each sign-in once.
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge,
          code: await appCode(c.secret),
        })
      ).status
    ).toBe(401);
  });

  it("stays as it was for customers without it", async () => {
    const c = await newCustomer();
    const res = await login(c);
    expect(res.data.mfaRequired).toBe(false);
    expect(res.cookie).toBeTruthy();
    expect((await get("mfa/status", c.cookie)).data).toEqual({
      mfaEnabled: false,
      hasPassword: true,
      recoveryCodesLeft: 0,
    });
  });

  it("takes a recovery code once", async () => {
    const c = await enrolled();
    const [first, second] = await Promise.all(
      [await challenge(c), await challenge(c)].map((sessionChallenge) =>
        post("mfa/verify", { sessionChallenge, recoveryCode: c.codes[0] })
      )
    );
    expect([first.status, second.status].sort()).toEqual([200, 401]);
    expect((await notices(c.email)).at(-1)).toMatchObject({
      kind: "recovery_code_used",
      appName: null,
      codesLeft: 9,
    });
    expect(await events(c)).toEqual(
      expect.arrayContaining([
        "tenant_mfa_enabled",
        "tenant_mfa_recovery_code_used",
      ])
    );
  });

  it("isn't passed by a password reset, which also ends open sign-ins", async () => {
    const c = await enrolled();
    const open = await challenge(c);
    expect((await resetPassword(c, "Another!Secure456")).status).toBe(200);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: open,
          code: await appCode(c.secret),
        })
      ).status
    ).toBe(401);
    expect((await challenge(c, "Another!Secure456")).length).toBe(64);
  });

  it("keeps customers' and users' sign-ins apart", async () => {
    const c = await enrolled();
    const sessionChallenge = await challenge(c);
    const res = await call(
      "POST",
      "/api/auth/mfa/verify",
      { sessionChallenge, code: await appCode(c.secret) },
      { Authorization: `Bearer ${c.key}` }
    );
    expect(res.status).toBe(401);

    const { setupToken } = await replacePhone(c, c.codes[0]);
    const finish = await call(
      "POST",
      "/api/auth/mfa/recover/finish",
      { setupToken },
      { Authorization: `Bearer ${c.key}` }
    );
    expect(finish.status).toBe(401);
  });

  it("moves to a new phone and signs everyone else out", async () => {
    const c = await enrolled();
    const { setupToken, secret, codes } = await replacePhone(c, c.codes[0]);
    expect((await get("me", c.cookie)).status).toBe(200);
    const done = await post("mfa/recover/finish", { setupToken });
    expect(done.status).toBe(200);
    expect((await get("me", done.cookie!)).status).toBe(200);
    expect((await get("me", c.cookie)).status).toBe(401);
    for (const [answer, expected] of [
      [{ code: await appCode(c.secret) }, 401],
      [{ recoveryCode: c.codes[1] }, 401],
      [{ code: await appCode(secret) }, 200],
      [{ recoveryCode: codes[0] }, 200],
    ] as const) {
      const sessionChallenge = await challenge(c);
      const res = await post("mfa/verify", { sessionChallenge, ...answer });
      expect(res.status).toBe(expected);
    }
  });

  it("can't be changed with just a session", async () => {
    const c = await enrolled();
    for (const path of ["mfa/disable", "mfa/recovery-codes"]) {
      const code = await appCode(c.secret);
      expect((await post(path, { code }, c.cookie)).status).toBe(400);
      expect(
        (await post(path, { password: PASSWORD, code: "000000" }, c.cookie))
          .status
      ).toBe(401);
    }
    const off = await post(
      "mfa/disable",
      { password: PASSWORD, code: await appCode(c.secret) },
      c.cookie
    );
    expect(off.status).toBe(200);
    expect(await row(c)).toMatchObject({ mfaEnabled: false, mfaSecret: null });
  });

  it("keeps settings for signed-in customers", async () => {
    for (const path of ["setup", "confirm", "enable", "disable"]) {
      expect((await post(`mfa/${path}`, {})).status).toBe(401);
    }
  });

  it("freezes the login but not the customer's app", async () => {
    const c = await enrolled();
    const { setupToken } = await replacePhone(c, c.codes[0]);
    const thief = await post("mfa/recover/finish", { setupToken });
    const link = await openLastLink(c.email);
    expect(link.data).toEqual({ result: "frozen", kind: "customer" });
    expect((await get("me", thief.cookie!)).status).toBe(401);
    expect((await login(c)).error?.code).toBe("ACCOUNT_FROZEN");
    expect((await login(c, "Wrong!12345")).status).toBe(401);
    const register = await call(
      "POST",
      "/api/auth/login",
      { email: "nobody@example.com", password: PASSWORD },
      { Authorization: `Bearer ${c.key}` }
    );
    expect(register.error?.code).toBe("AUTHENTICATION_ERROR");
  });
});

describe("a user who lost their phone and codes", () => {
  async function userOf(c: Customer, frozen = false) {
    const [user] = await adminDb
      .insert(users)
      .values({
        tenantId: c.id,
        email: `user-${randomUUID()}@example.com`,
        passwordHash,
        isVerified: true,
        mfaEnabled: true,
        mfaSecret: encryptMfaSecret(generateSecret()),
        frozenAt: frozen ? new Date() : null,
      })
      .returning();
    await adminDb.insert(recoveryCodes).values({
      tenantId: c.id,
      userId: user.id,
      setId: randomUUID(),
      codeHash: "v1.x",
    });
    await adminDb.insert(sessions).values({
      tenantId: c.id,
      userId: user.id,
      tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    return user;
  }
  const userRow = async (id: string) =>
    (await adminDb.select().from(users).where(eq(users.id, id)))[0];

  it("is helped by the app's owner, who proves it's them", async () => {
    const c = await enrolled();
    const user = await userOf(c);
    const path = `users/${user.id}/reset-two-factor`;
    expect((await post(path, {}, c.cookie)).status).toBe(400);
    expect((await post(path, { password: PASSWORD }, c.cookie)).status).toBe(
      400
    );
    expect((await userRow(user.id)).mfaEnabled).toBe(true);
    const res = await post(
      path,
      { password: PASSWORD, code: await appCode(c.secret) },
      c.cookie
    );
    expect(res.data).toEqual({ wasFrozen: false });
    expect(await userRow(user.id)).toMatchObject({
      mfaEnabled: false,
      mfaSecret: null,
      passwordHash,
    });
    expect(
      await adminDb
        .select()
        .from(recoveryCodes)
        .where(eq(recoveryCodes.userId, user.id))
    ).toHaveLength(0);
    const [session] = await adminDb
      .select()
      .from(sessions)
      .where(eq(sessions.userId, user.id));
    expect(session.isRevoked).toBe(true);
    expect(await notices(user.email)).toMatchObject([
      { kind: "two_factor_reset", needsNewPassword: false },
    ]);
  });

  it("loses the password too when the account was frozen", async () => {
    const c = await newCustomer();
    const user = await userOf(c, true);
    const listed = await get("users", c.cookie);
    expect(listed.data.entries[0]).toMatchObject({ id: user.id, frozen: true });
    expect(listed.data.entries[0].mfaSecret).toBeUndefined();
    const res = await post(
      `users/${user.id}/reset-two-factor`,
      { password: PASSWORD },
      c.cookie
    );
    expect(res.data).toEqual({ wasFrozen: true });
    expect(await userRow(user.id)).toMatchObject({
      frozenAt: null,
      mfaEnabled: false,
      passwordHash: null,
    });
    expect(await notices(user.email)).toMatchObject([
      { kind: "two_factor_reset", needsNewPassword: true },
    ]);
  });

  it("can't be reset by another customer", async () => {
    const [mine, other] = [await newCustomer(), await newCustomer()];
    const user = await userOf(mine);
    const proof = { password: PASSWORD };
    for (const id of [user.id, randomUUID(), "x"]) {
      const res = await post(
        `users/${id}/reset-two-factor`,
        proof,
        other.cookie
      );
      expect(res.status).toBe(404);
    }
    expect((await userRow(user.id)).mfaEnabled).toBe(true);
  });
});

describe("a customer who lost their phone and codes", () => {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);

  it("waits 72 hours, with an email that can stop it", async () => {
    const c = await enrolled();
    await expect(finishCustomerReset(c.email)).rejects.toThrow(/request/i);
    await requestCustomerReset(c.email);
    expect((await notices(c.email)).at(-1)?.kind).toBe("reset_requested");
    await expect(finishCustomerReset(c.email)).rejects.toThrow(/72 hours/);

    expect((await openLastLink(c.email)).data.result).toBe("cancelled");
    expect((await row(c)).mfaResetRequestedAt).toBeNull();
    await expect(finishCustomerReset(c.email)).rejects.toThrow(/request/i);
    expect((await get("me", c.cookie)).status).toBe(200);
  });

  it("is stopped by a sign-in with the phone or a recovery code", async () => {
    const c = await enrolled();
    for (const answer of [
      { code: await appCode(c.secret) },
      { recoveryCode: c.codes[0] },
    ]) {
      await requestCustomerReset(c.email);
      const sessionChallenge = await challenge(c);
      await post("mfa/verify", { sessionChallenge, ...answer });
      expect((await row(c)).mfaResetRequestedAt).toBeNull();
    }
  });

  it("afterwards needs a new password from the mailbox", async () => {
    const c = await enrolled();
    await requestCustomerReset(c.email);
    const set = (at: Date) =>
      adminDb
        .update(tenants)
        .set({ mfaResetRequestedAt: at })
        .where(eq(tenants.id, c.id));
    await set(ago(15 * 24));
    await expect(finishCustomerReset(c.email)).rejects.toThrow(/request/i);
    await set(ago(73));
    await finishCustomerReset(c.email);
    expect((await login(c)).status).toBe(401);
    expect(
      await adminDb
        .select()
        .from(tenantSessions)
        .where(eq(tenantSessions.tenantId, c.id))
    ).toHaveLength(0);
    await resetPassword(c, "Another!Secure456");
    expect((await login(c, "Another!Secure456")).data.mfaRequired).toBe(false);
  });

  it("gets a frozen account back, without the old password or links", async () => {
    const c = await enrolled();
    await expect(unfreezeCustomer(c.email)).rejects.toThrow(/frozen/);
    await replacePhone(c, c.codes[0]);
    await openLastLink(c.email);
    await unfreezeCustomer(c.email);
    expect(await row(c)).toMatchObject({ frozenAt: null, mfaEnabled: false });
    expect((await login(c)).status).toBe(401);
    const open = await adminDb
      .select()
      .from(otpTokens)
      .where(and(eq(otpTokens.tenantId, c.id), isNull(otpTokens.usedAt)));
    expect(open).toHaveLength(0);
  });
});
