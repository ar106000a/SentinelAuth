// What someone tries with a race, a copy of the database or its logs.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import argon2 from "argon2";
import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  mfaEnrollments,
  recoveryCodes,
  sessions,
  users,
} from "../db/schema/index.js";
import { withTenant } from "../db/with-tenant.js";
import { backgroundWorkDone } from "../lib/background.js";
import { runDataRetention } from "../services/data-retention.service.js";
import { sendSecurityNotice } from "../services/email.service.js";
import { gdprDeleteUser } from "../services/user-management.service.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { generate } from "./utils/totp.js";
import { turnOnTwoFactor } from "./utils/two-factor.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const PASSWORD = "SecurePassword!123";
const owners = [1, 2].map((n) => `attacks-${n}-${randomUUID()}@test.com`);
const apps: { id: string; key: string }[] = [];
let passwordHash: string;

interface Person {
  tenantId: string;
  key: string;
  id: string;
  email: string;
  secret: string;
  codes: string[];
}

async function post(key: string, path: string, body: object, token = "") {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        ...(token ? { "X-User-Token": token } : {}),
      },
      body: JSON.stringify(body),
    })
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = (await res.json()) as { data: any };
  return { status: res.status, data };
}
const auth = (p: Person, path: string, body: object, token?: string) =>
  post(p.key, `/api/auth/${path}`, body, token);
const login = (p: Person) =>
  auth(p, "login", { email: p.email, password: PASSWORD });

async function enrolled(of = 0): Promise<Person> {
  const { id: tenantId, key } = apps[of];
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email: `person-${randomUUID()}@example.com`,
      passwordHash,
      isVerified: true,
    })
    .returning();
  const p = { tenantId, key, id: user.id, email: user.email };
  const person = { ...p, secret: "", codes: [] as string[] };
  const { accessToken } = (await login(person)).data;
  const { secret, recoveryCodes: codes } = await turnOnTwoFactor(
    { Authorization: `Bearer ${key}`, "X-User-Token": accessToken },
    PASSWORD
  );
  return Object.assign(person, { secret, codes });
}

async function readyToFinish(p: Person, recoveryCode: string) {
  const { sessionChallenge } = (await login(p)).data;
  const { data } = await auth(p, "mfa/recover", {
    sessionChallenge,
    recoveryCode,
  });
  const confirmed = await auth(p, "mfa/recover/confirm", {
    setupToken: data.setupToken,
    code: await generate({ secret: data.secret }),
  });
  expect(confirmed.status).toBe(200);
  return { ...data, codes: confirmed.data.recoveryCodes } as {
    setupToken: string;
    secret: string;
    codes: string[];
  };
}

const row = async (p: Person) =>
  (await adminDb.select().from(users).where(eq(users.id, p.id)))[0];
const liveSessions = async (p: Person) =>
  (
    await adminDb
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, p.id), eq(sessions.isRevoked, false)))
  ).length;

beforeAll(async () => {
  passwordHash = await argon2.hash(PASSWORD, { memoryCost: 1024, timeCost: 2 });
  for (const adminEmail of owners) {
    const { tenant, rawSecret } = await seedTenant({ adminEmail });
    apps.push({ id: tenant.id, key: rawSecret });
  }
});
afterAll(() => cleanupTenants(owners));

describe("two things at the same moment", () => {
  it.each([1, 2, 3])(
    "a freeze always wins against finishing a replacement (%s)",
    async () => {
      const p = await enrolled();
      const { setupToken } = await readyToFinish(p, p.codes[0]);
      const { link } = vi
        .mocked(sendSecurityNotice)
        .mock.calls.filter(([to]) => to === p.email)
        .at(-1)![1];
      const token = new URL(link!).hash.slice(1);
      const [frozen] = await Promise.all([
        post("", "/dashboard/security-link", { token }),
        auth(p, "mfa/recover/finish", { setupToken }),
      ]);
      expect(frozen.status).toBe(200);
      expect((await row(p)).frozenAt).not.toBeNull();
      expect(await liveSessions(p)).toBe(0);
      expect((await login(p)).status).toBe(403);
    }
  );

  it("one code is good for a sign-in or a new phone, not for both", async () => {
    const p = await enrolled();
    const { setupToken } = await readyToFinish(p, p.codes[0]);
    const { sessionChallenge } = (await login(p)).data;
    const results = await Promise.all([
      auth(p, "mfa/recover/finish", { setupToken }),
      auth(p, "mfa/verify", { sessionChallenge, recoveryCode: p.codes[0] }),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("two replacements with two codes leave one phone", async () => {
    const p = await enrolled();
    const first = await readyToFinish(p, p.codes[0]);
    const second = await readyToFinish(p, p.codes[1]);
    const results = await Promise.all(
      [first, second].map(({ setupToken }) =>
        auth(p, "mfa/recover/finish", { setupToken })
      )
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(await liveSessions(p)).toBe(1);
    const left = await adminDb
      .select()
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, p.id));
    expect(left).toHaveLength(10);
    expect(new Set(left.map((c) => c.setId)).size).toBe(1);
  });
});

describe("someone with the database or the logs", () => {
  it("can't make a code of theirs count for another account", async () => {
    const [mine, target] = [await enrolled(), await enrolled()];
    const [own] = await adminDb
      .select()
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, mine.id));
    expect(own.codeHash).toMatch(/^v1\./);
    await adminDb
      .update(recoveryCodes)
      .set({ userId: target.id })
      .where(eq(recoveryCodes.userId, mine.id));
    for (const recoveryCode of mine.codes.slice(0, 3)) {
      const { sessionChallenge } = (await login(target)).data;
      const res = await auth(target, "mfa/verify", {
        sessionChallenge,
        recoveryCode,
      });
      expect(res.status).toBe(401);
    }
  });

  it("finds no code, key or token in the logs or the tables", async () => {
    const lines: string[] = [];
    const spies = (["log", "warn", "error", "info"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...args) => {
        lines.push(args.map(String).join(" "));
      })
    );
    const p = await enrolled();
    const phone = await readyToFinish(p, p.codes[0]);
    const tables = JSON.stringify([
      await adminDb.select().from(recoveryCodes),
      await adminDb.select().from(mfaEnrollments),
      await row(p),
    ]);
    await auth(p, "mfa/recover/finish", { setupToken: phone.setupToken });
    await backgroundWorkDone();
    spies.forEach((spy) => spy.mockRestore());
    expect(lines.join("\n")).toContain("/api/auth/mfa/recover");
    for (const secret of [
      ...p.codes,
      ...phone.codes,
      p.secret,
      phone.secret,
      phone.setupToken,
    ]) {
      expect(lines.join("\n")).not.toContain(secret);
      expect(tables).not.toContain(secret);
      expect(tables).not.toContain(secret.replaceAll("-", ""));
    }
  });

  it("reaches only one app's rows with that app's access", async () => {
    const other = await enrolled(1);
    await readyToFinish(other, other.codes[0]);
    const [codes, changes] = await withTenant(apps[0].id, async (client) => [
      await drizzle(client).select().from(recoveryCodes),
      await drizzle(client).select().from(mfaEnrollments),
    ]);
    expect(codes.every((c) => c.tenantId === apps[0].id)).toBe(true);
    expect(changes.every((c) => c.tenantId === apps[0].id)).toBe(true);
  });
});

describe("what stays behind", () => {
  it("nothing of a deleted user", async () => {
    const p = await enrolled();
    await readyToFinish(p, p.codes[0]);
    await gdprDeleteUser(p.tenantId, p.id);
    for (const table of [recoveryCodes, mfaEnrollments]) {
      const rows = await adminDb
        .select()
        .from(table)
        .where(eq(table.userId, p.id));
      expect(rows).toHaveLength(0);
    }
  });

  it("nothing of a change that was never finished", async () => {
    const p = await enrolled();
    const { setupToken } = await readyToFinish(p, p.codes[0]);
    await adminDb
      .update(mfaEnrollments)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(mfaEnrollments.userId, p.id));
    expect((await auth(p, "mfa/recover/finish", { setupToken })).status).toBe(
      401
    );
    expect((await runDataRetention()).mfa_enrollments).toBeGreaterThan(0);
  });
});
