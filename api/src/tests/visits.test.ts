// The visit counter: totals per page and day, nothing about who came.
import argon2 from "argon2";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { generateSecret } from "otplib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../index.js";
import { env } from "../config/env.js";
import { adminDb } from "../db/index.js";
import { siteVisits, tenants, tenantSessions } from "../db/schema/index.js";
import { redis } from "../lib/redis.js";
import { getVisits } from "../services/visits.service.js";
import { encryptMfaSecret, sha256 } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const BROWSER = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Safari/605.1.15";
const today = new Date().toISOString().slice(0, 10);

const visit = (page: unknown, ip = "9.9.9.1", agent = BROWSER) =>
  app.fetch(
    new Request("http://localhost/visits", {
      method: "POST",
      // What a browser sends to another address without asking first.
      headers: {
        "Content-Type": "text/plain;charset=UTF-8",
        "x-forwarded-for": ip,
        "User-Agent": agent,
      },
      body: JSON.stringify({ page }),
    })
  );
const counted = async () =>
  Object.fromEntries(
    (
      await adminDb.select().from(siteVisits).where(eq(siteVisits.day, today))
    ).map((r) => [r.page, [r.views, r.visitors]])
  );

async function clear() {
  await adminDb.delete(siteVisits);
  const keys = await redis.keys("visitors:*");
  if (keys.length > 0) await redis.del(keys);
}
beforeEach(clear);
afterAll(clear);

describe("counting", () => {
  it("counts every view, and each visitor once", async () => {
    expect((await visit("/pricing")).status).toBe(200);
    await visit("/pricing");
    await visit("/");
    await visit("/pricing", "9.9.9.2");
    expect(await counted()).toEqual({
      "": [4, 2],
      "/": [1, 1],
      "/pricing": [3, 2],
    });
  });

  it("counts two people behind one address by their browsers", async () => {
    await visit("/");
    await visit("/", "9.9.9.1", BROWSER.replace("Macintosh", "Windows"));
    expect((await counted())[""]).toEqual([2, 2]);
  });

  it("counts the documentation's pages too", async () => {
    await visit("/docs");
    await visit("/docs/quickstart");
    await visit("/docs/no-such-page");
    expect(await counted()).toEqual({
      "": [2, 1],
      "/docs": [1, 1],
      "/docs/quickstart": [1, 1],
    });
  });

  it("leaves out bots, unknown pages and nonsense", async () => {
    const answers = [
      await visit("/", "9.9.9.1", "Mozilla/5.0 (compatible; Googlebot/2.1)"),
      await visit("/", "9.9.9.1", ""),
      await visit("/no-such-page"),
      await visit("/reset-password?email=ada@x.com"),
      await visit(""),
      await visit({ a: 1 }),
      await app.fetch(
        new Request("http://localhost/visits", { method: "POST", body: "{" })
      ),
    ];
    // The same answer to everyone: nothing to learn here.
    expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200));
    expect(await counted()).toEqual({});
  });

  it("keeps no address or browser anywhere, and forgets the day soon", async () => {
    await visit("/", "203.0.113.77");
    const keys = await redis.keys("visitors:*");
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key).not.toContain("203.0.113.77");
      expect(await redis.type(key)).toBe("string");
      const stored = (await redis.getBuffer(key))!.toString("latin1");
      expect(stored).not.toMatch(/203\.0\.113\.77|Mozilla/);
      const ttl = await redis.ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(2 * 24 * 60 * 60);
    }
  });
});

describe("reading", () => {
  it("gives 30 days with empty ones, and the most opened pages", async () => {
    await adminDb.insert(siteVisits).values([
      { day: "2026-03-31", page: "", views: 7, visitors: 5 },
      { day: "2026-03-31", page: "/", views: 3, visitors: 3 },
      { day: "2026-03-31", page: "/pricing", views: 4, visitors: 2 },
      { day: "2026-03-02", page: "", views: 1, visitors: 1 },
      { day: "2026-03-01", page: "", views: 90, visitors: 90 },
    ]);
    const { days, pages } = await getVisits(new Date("2026-03-31T23:00:00Z"));
    expect(days).toHaveLength(30);
    expect(days[0]).toEqual({ day: "2026-03-02", views: 1, visitors: 1 });
    expect(days[1]).toEqual({ day: "2026-03-03", views: 0, visitors: 0 });
    expect(days[29]).toEqual({ day: "2026-03-31", views: 7, visitors: 5 });
    expect(pages).toEqual([
      { page: "/pricing", views: 4 },
      { page: "/", views: 3 },
    ]);
  });
});

describe("the owner page's overview", () => {
  const email = `visits-${randomUUID()}@sentineltest.com`;
  const token = randomUUID();
  beforeAll(async () => {
    const { tenant } = await seedTenant({ adminEmail: email });
    env.OWNER_EMAIL = email;
    await adminDb
      .update(tenants)
      .set({
        passwordHash: await argon2.hash("x"),
        mfaEnabled: true,
        mfaSecret: encryptMfaSecret(generateSecret()),
      })
      .where(eq(tenants.id, tenant.id));
    await adminDb.insert(tenantSessions).values({
      tenantId: tenant.id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + 60_000),
    });
  });
  afterAll(async () => {
    env.OWNER_EMAIL = undefined;
    await cleanupTenants([email]);
  });

  it("shows the visits next to the number of customers and users", async () => {
    await visit("/");
    const res = await app.fetch(
      new Request("http://localhost/dashboard/owner/overview", {
        headers: { Cookie: `dashboard_session=${token}` },
      })
    );
    const { data } = (await res.json()) as {
      data: {
        customers: number;
        newCustomers: number;
        users: number;
        visits: { days: { views: number }[] };
      };
    };
    expect(data.customers).toBeGreaterThan(0);
    expect(data.newCustomers).toBeGreaterThan(0);
    expect(typeof data.users).toBe("number");
    expect(data.visits.days.at(-1)?.views).toBe(1);
  });
});
