// The dashboard's Risk check page: is it set up right, and what would a limit
// have done?
import { randomBytes } from "crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { riskChecks, tenantSessions } from "../db/schema/index.js";
import type {
  RiskCheckPage,
  RiskCheckReport,
} from "../services/risk-check-report.service.js";
import { sha256 } from "../utils/crypto.js";
import { cleanupTenants } from "./utils/seed.js";
import { DAY, riskApp, type RiskApp } from "./utils/risk-check.js";

const emails: string[] = [];
let shop: RiskApp;
let cookie: string;

async function signedIn(on: RiskApp) {
  const token = randomBytes(32).toString("hex");
  await adminDb.insert(tenantSessions).values({
    tenantId: on.id,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + DAY),
  });
  return `dashboard_session=${token}`;
}

const call = (path: string, init: RequestInit = {}) =>
  app.fetch(
    new Request(`http://localhost/dashboard/risk-check${path}`, {
      ...init,
      headers: { Cookie: cookie, "Content-Type": "application/json" },
    })
  );
async function read<T>(path: string): Promise<T> {
  const res = await call(path);
  const body = (await res.json()) as { data: T };
  if (res.status !== 200) throw new Error(JSON.stringify(body));
  return body.data;
}
const report = () => read<RiskCheckReport>("?days=30");
const list = (query = "") => read<RiskCheckPage>(`/checks?${query}`);

type Row = Partial<typeof riskChecks.$inferInsert>;
/** Rows as the API stores them. */
const seed = (count: number, row: (i: number) => Row = () => ({})) =>
  adminDb
    .insert(riskChecks)
    .values(
      Array.from({ length: count }, (_, i) => ({
        tenantId: shop.id,
        userId: `user_${i}`,
        deviceHash: `device_${i}`,
        ipAddress: `39.32.0.${i % 250}`,
        score: 0.1,
        status: "scored",
        signals: [],
        missing: [],
        history: "enough",
        outcome: "completed",
        features: { recent_failed_attempts: i % 2 },
        ...row(i),
      }))
    )
    .returning();

beforeEach(async () => {
  shop = await riskApp();
  emails.push(shop.adminEmail);
  cookie = await signedIn(shop);
});
afterAll(() => cleanupTenants(emails));

describe("the report", () => {
  it("is empty before the first call", async () => {
    expect(await report()).toMatchObject({
      limit: 50_000,
      usedThisMonth: 0,
      totals: { checks: 0, users: 0 },
      scores: [],
      warnings: [],
    });
  });

  it("counts answers and users", async () => {
    await seed(3);
    await seed(2, () => ({
      userId: "new",
      score: null,
      status: "no_history",
      history: "none",
    }));
    await seed(1, () => ({ score: null, status: "engine_unavailable" }));
    await seed(5, () => ({ createdAt: new Date(Date.now() - 31 * DAY) }));
    expect((await report()).totals).toEqual({
      checks: 6,
      scored: 3,
      noHistory: 2,
      engineUnavailable: 1,
      users: 4,
      usersWithEnoughHistory: 3,
      withOutcome: 6,
      takeoversWithoutScore: 0,
    });
  });

  it("says for every score how the sign-ins ended", async () => {
    await seed(2, () => ({ score: 0.29 }));
    await seed(1, () => ({ score: 0.29, outcome: null }));
    await seed(1, () => ({ score: 0.7, outcome: "challenge_passed" }));
    await seed(1, () => ({ score: 0.7, outcome: "challenge_failed" }));
    await seed(1, () => ({ score: 1, outcome: "account_takeover" }));
    await seed(1, () => ({
      score: null,
      status: "no_history",
      outcome: "account_takeover",
    }));
    const { scores, totals } = await report();
    const none = { total: 0, confirmed: 0, failed: 0, takeovers: 0 };
    expect(scores).toEqual([
      { ...none, percent: 29, total: 3 },
      { ...none, percent: 70, total: 2, confirmed: 1, failed: 1 },
      { ...none, percent: 100, total: 1, takeovers: 1 },
    ]);
    expect(totals.takeoversWithoutScore).toBe(1);
  });

  it("holds nothing of another app", async () => {
    await seed(3);
    const other = await riskApp();
    emails.push(other.adminEmail);
    cookie = await signedIn(other);
    expect((await report()).totals.checks).toBe(0);
    expect((await list()).total).toBe(0);
  });
});

describe("setup warnings", () => {
  const warnings = async () => (await report()).warnings;

  it("aren't given for a healthy app", async () => {
    await seed(60);
    expect(await warnings()).toEqual([]);
  });

  it("aren't given before there is enough to judge", async () => {
    await seed(19, () => ({
      outcome: null,
      signals: ["new_device"],
      missing: ["location"],
      ipAddress: "10.0.0.1",
      features: {},
    }));
    expect(await warnings()).toEqual([]);
  });

  it.each<[string, (i: number) => Row]>([
    ["no_outcomes", () => ({ outcome: null })],
    ["devices_not_kept", () => ({ signals: ["new_device"] })],
    ["no_location", () => ({ missing: ["location"] })],
    ["same_address", () => ({ ipAddress: "203.0.113.9" })],
    ["shared_device", () => ({ deviceHash: "web" })],
    ["no_failures", () => ({ features: { recent_failed_attempts: 0 } })],
  ])("say %s", async (name, row) => {
    await seed(60, row);
    expect(await warnings()).toEqual([name]);
  });
});

describe("the list", () => {
  it("shows the newest first, in pages, without what is internal", async () => {
    await seed(25, (i) => ({ createdAt: new Date(Date.now() - i * 1000) }));
    const first = await list("limit=20");
    expect(first).toMatchObject({ total: 25, page: 1, totalPages: 2 });
    expect(first.entries[0].userId).toBe("user_0");
    expect((await list("limit=20&page=2")).entries).toHaveLength(5);
    expect(first.entries[0]).not.toHaveProperty("deviceHash");
    expect(first.entries[0]).not.toHaveProperty("tenantId");
  });

  it("filters by user, score and outcome", async () => {
    await seed(1, () => ({ userId: "a%b", score: 0.9 }));
    await seed(1, () => ({ userId: "aXb", outcome: null }));
    await seed(1, () => ({ userId: "c", outcome: "account_takeover" }));
    const users = async (query: string) =>
      (await list(query)).entries.map((e) => e.userId);
    expect(await users("user=a%25")).toEqual(["a%b"]);
    expect(await users("minScore=0.5")).toEqual(["a%b"]);
    expect(await users("outcome=account_takeover")).toEqual(["c"]);
    expect(await users("outcome=none")).toEqual(["aXb"]);
  });

  it.each(["minScore=2", "outcome=fine", "page=0"])(
    "refuses %s",
    async (query) => {
      expect((await call(`/checks?${query}`)).status).toBe(400);
    }
  );
});

it("shows the month's checks on the Usage page", async () => {
  await shop.check();
  const res = await app.fetch(
    new Request("http://localhost/dashboard/billing", {
      headers: { Cookie: cookie },
    })
  );
  expect(await res.json()).toMatchObject({
    data: { usage: { riskChecks: 1 }, limits: { riskChecks: 50_000 } },
  });
});

describe("what the owner can do", () => {
  it("reports a takeover, and the device is forgotten", async () => {
    const [check] = await seed(1, () => ({ learned: true }));
    const res = await call(`/checks/${check.id}/takeover`, { method: "POST" });
    expect(res.status).toBe(200);
    const [after] = await adminDb
      .select()
      .from(riskChecks)
      .where(eq(riskChecks.id, check.id));
    expect(after).toMatchObject({
      outcome: "account_takeover",
      learned: false,
    });
  });

  it("deletes one user's data", async () => {
    await seed(2);
    const res = await call("/users/delete", {
      method: "POST",
      body: JSON.stringify({ userId: "user_0" }),
    });
    expect(res.status).toBe(200);
    expect((await list()).entries.map((e) => e.userId)).toEqual(["user_1"]);
  });

  it("needs a dashboard login", async () => {
    const [check] = await seed(1);
    cookie = "";
    const answers = await Promise.all([
      call("?days=30"),
      call("/checks"),
      call(`/checks/${check.id}/takeover`, { method: "POST" }),
      call("/users/delete", { method: "POST", body: '{"userId":"user_0"}' }),
    ]);
    expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401]);
  });

  it("can't touch another app's check", async () => {
    const [check] = await seed(1);
    const other = await riskApp();
    emails.push(other.adminEmail);
    cookie = await signedIn(other);
    const res = await call(`/checks/${check.id}/takeover`, { method: "POST" });
    expect(res.status).toBe(404);
  });
});
