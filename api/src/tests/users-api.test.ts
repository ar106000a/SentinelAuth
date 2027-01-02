// A customer's own server manages its users with the secret key.
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { riskLogs, sessions, tenants, users } from "../db/schema/index.js";
import { hashPassword } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const PASSWORD = "Correct-horse-battery-7";
const emails: string[] = [];
let passwordHash: string;

interface Answer<T> {
  status: number;
  data: T;
  error?: { code: string; message: string };
}
interface User {
  id: string;
  email: string;
  blocked: boolean;
}
interface Page {
  users: User[];
  nextCursor: string | null;
}

async function newApp() {
  const adminEmail = `users-api-${randomUUID()}@test.com`;
  emails.push(adminEmail);
  const { tenant, rawSecret, publishableKey } = await seedTenant({
    adminEmail,
  });
  const call = async <T = unknown>(
    method: string,
    path: string,
    headers: Record<string, string> = {}
  ): Promise<Answer<T>> => {
    const res = await app.fetch(
      new Request(`http://localhost/api/users${path}`, {
        method,
        headers: { Authorization: `Bearer ${rawSecret}`, ...headers },
      })
    );
    const json = (await res.json()) as Omit<Answer<T>, "status">;
    return { status: res.status, ...json };
  };
  const addUser = async (email = `${randomUUID()}@example.com`) => {
    const [{ id }] = await adminDb
      .insert(users)
      .values({ tenantId: tenant.id, email, passwordHash, isVerified: true })
      .returning({ id: users.id });
    return { id, email };
  };
  const signIn = async (email: string) => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${publishableKey}`,
          Origin: "https://app.example.com",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password: PASSWORD }),
      })
    );
    return res.status;
  };
  return { id: tenant.id, publishableKey, call, addUser, signIn };
}
type App = Awaited<ReturnType<typeof newApp>>;

let shop: App;
let other: App;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  [shop, other] = await Promise.all([newApp(), newApp()]);
});
afterAll(() => cleanupTenants(emails));

describe("who may call it", () => {
  it("refuses the publishable key, even from an allowed website", async () => {
    const res = await shop.call("GET", "", {
      Authorization: `Bearer ${shop.publishableKey}`,
      Origin: "https://app.example.com",
    });
    expect(res.status).toBe(403);
    expect(res.error?.code).toBe("SECRET_KEY_REQUIRED");
  });

  it("refuses a secret key that may still be in the app's public code", async () => {
    const legacy = await newApp();
    const { id } = await legacy.addUser();
    await adminDb
      .update(tenants)
      .set({ legacyKeysUntil: new Date(Date.now() + 60_000) })
      .where(eq(tenants.id, legacy.id));
    for (const [method, path] of [
      ["GET", ""],
      ["GET", `/${id}`],
      ["DELETE", `/${id}`],
      ["POST", `/${id}/block`],
    ]) {
      const res = await legacy.call(method, path);
      expect(res.error?.code, `${method} ${path}`).toBe("SECRET_KEY_REQUIRED");
    }
  });

  it("finds no user of another app, whatever is asked", async () => {
    const { id, email } = await other.addUser();
    for (const [method, path] of [
      ["GET", `/${id}`],
      ["DELETE", `/${id}`],
      ["POST", `/${id}/block`],
      ["POST", `/${id}/unblock`],
      ["GET", `/${id}/sessions`],
      ["DELETE", `/${id}/sessions`],
      ["DELETE", `/${id}/sessions/${randomUUID()}`],
    ]) {
      const res = await shop.call(method, path);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    const found = await shop.call<Page>("GET", `?email=${email}`);
    expect(found.data.users).toEqual([]);
    expect((await other.call("GET", `/${id}`)).status).toBe(200);
  });

  it("answers 404 for an ID that isn't one", async () => {
    expect((await shop.call("GET", "/42")).status).toBe(404);
    expect((await shop.call("GET", "/42/sessions")).status).toBe(404);
  });
});

describe("reading", () => {
  it("returns one user, without the password or two-factor secrets", async () => {
    const { id, email } = await shop.addUser();
    const res = await shop.call("GET", `/${id}`);
    expect(res.data).toEqual({
      id,
      email,
      isVerified: true,
      mfaEnabled: false,
      blocked: false,
      frozen: false,
      lastLoginAt: null,
      createdAt: expect.any(String),
    });
  });

  it("finds a user by email, however it is written", async () => {
    const { id, email } = await shop.addUser();
    const res = await shop.call<Page>(
      "GET",
      `?email=${encodeURIComponent(email.toUpperCase())}`
    );
    expect(res.data.users.map((user) => user.id)).toEqual([id]);
    expect(res.data.nextCursor).toBeNull();
  });

  it("goes through all users once, newest first, also when some are as old", async () => {
    const big = await newApp();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await big.addUser()).id);
    // The same moment for all, down to the microsecond.
    await adminDb
      .update(users)
      .set({ createdAt: new Date("2027-01-01T00:00:00Z") })
      .where(eq(users.tenantId, big.id));
    const newest = (await big.addUser()).id;

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Answer<Page> = await big.call<Page>(
        "GET",
        `?limit=2${cursor ? `&cursor=${cursor}` : ""}`
      );
      seen.push(...page.data.users.map((user) => user.id));
      cursor = page.data.nextCursor;
      pages++;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(seen[0]).toBe(newest);
    expect([...seen].sort()).toEqual([...ids, newest].sort());
  });

  it("keeps its place when users of the last page were deleted", async () => {
    const big = await newApp();
    for (let i = 0; i < 4; i++) await big.addUser();
    const first = await big.call<Page>("GET", "?limit=2");
    for (const { id } of first.data.users) await big.call("DELETE", `/${id}`);
    const second = await big.call<Page>(
      "GET",
      `?limit=2&cursor=${first.data.nextCursor}`
    );
    expect(second.data.users).toHaveLength(2);
    expect(second.data.nextCursor).toBeNull();
  });

  it("refuses a cursor or limit it can't use", async () => {
    for (const query of ["cursor=abc", "limit=0", "limit=101", "limit=x"]) {
      const res = await shop.call("GET", `?${query}`);
      expect(res.status, query).toBe(400);
    }
  });
});

describe("changing", () => {
  it("blocks and unblocks, and writes it to the audit log", async () => {
    const { id, email } = await shop.addUser();
    expect(await shop.signIn(email)).toBe(200);

    const blocked = await shop.call<User>("POST", `/${id}/block`);
    expect(blocked.data).toMatchObject({ id, blocked: true });
    expect(await shop.signIn(email)).toBe(403);
    const open = await shop.call<{ sessions: unknown[] }>(
      "GET",
      `/${id}/sessions`
    );
    expect(open.data.sessions).toEqual([]);

    const unblocked = await shop.call<User>("POST", `/${id}/unblock`);
    expect(unblocked.data).toMatchObject({ id, blocked: false });
    expect(await shop.signIn(email)).toBe(200);

    const logged = await adminDb
      .select({ type: riskLogs.eventType })
      .from(riskLogs)
      .where(and(eq(riskLogs.tenantId, shop.id), eq(riskLogs.userId, id)));
    const types = logged.map(({ type }) => type);
    expect(types).toContain("user_blocked");
    expect(types).toContain("user_unblocked");
  });

  it("deletes a user for good", async () => {
    const { id, email } = await shop.addUser();
    expect((await shop.call("DELETE", `/${id}`)).status).toBe(200);
    expect((await shop.call("GET", `/${id}`)).status).toBe(404);
    expect((await shop.call("DELETE", `/${id}`)).status).toBe(404);
    expect(await shop.signIn(email)).toBe(401);
  });

  it("lists sessions, ends one, then all", async () => {
    const { id, email } = await shop.addUser();
    for (let i = 0; i < 3; i++) expect(await shop.signIn(email)).toBe(200);

    const list = () =>
      shop.call<{ sessions: { id: string }[] }>("GET", `/${id}/sessions`);
    const before = (await list()).data.sessions;
    expect(before).toHaveLength(3);
    expect(before[0]).toEqual({
      id: expect.any(String),
      device: expect.any(String),
      ipAddress: null,
      createdAt: expect.any(String),
      lastUsedAt: expect.any(String),
    });

    const one = await shop.call("DELETE", `/${id}/sessions/${before[1].id}`);
    expect(one.data).toEqual({ ended: 1 });
    expect((await list()).data.sessions.map((s) => s.id)).not.toContain(
      before[1].id
    );
    const again = await shop.call("DELETE", `/${id}/sessions/${before[1].id}`);
    expect(again.status).toBe(404);

    const all = await shop.call("DELETE", `/${id}/sessions`);
    expect(all.data).toEqual({ ended: 2 });
    expect((await list()).data.sessions).toEqual([]);
    const rows = await adminDb
      .select({ isRevoked: sessions.isRevoked })
      .from(sessions)
      .where(eq(sessions.userId, id));
    expect(rows.every((row) => row.isRevoked)).toBe(true);
  });
});
