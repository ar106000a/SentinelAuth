// How much of the risk check API one app can use, and what is counted.
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import { RISK_CHECKS_PER_MONTH } from "../config/plans.js";
import { adminDb } from "../db/index.js";
import { riskChecks, tenantUsage } from "../db/schema/index.js";
import { usageMonth } from "../services/billing.service.js";
import { cleanupTenants } from "./utils/seed.js";
import { riskApp, type RiskApp } from "./utils/risk-check.js";

const emails: string[] = [];
let shop: RiskApp;

const usage = async () =>
  (
    await adminDb
      .select()
      .from(tenantUsage)
      .where(eq(tenantUsage.tenantId, shop.id))
  )[0];
const stored = () =>
  adminDb.select().from(riskChecks).where(eq(riskChecks.tenantId, shop.id));
const used = (count: number, month = usageMonth()) =>
  adminDb
    .insert(tenantUsage)
    .values({ tenantId: shop.id, month, riskChecks: count });

beforeEach(async () => {
  shop = await riskApp();
  emails.push(shop.adminEmail);
});
afterEach(() => {
  delete process.env.RATE_LIMIT_DISABLED;
  vi.restoreAllMocks();
});
afterAll(() => cleanupTenants(emails));

describe("the monthly limit", () => {
  it("is what the pricing page and the guide say", () => {
    expect(RISK_CHECKS_PER_MONTH).toBe(50_000);
  });

  it("counts checks, not repeats, failures, users or emails", async () => {
    const headers = { "Idempotency-Key": randomUUID() };
    await Promise.all([shop.check({}, headers), shop.check({}, headers)]);
    await shop.check({}, headers);
    await shop.check({ completed: true });
    await shop.post("/failures", { userId: "user_1" });
    expect(await usage()).toMatchObject({
      month: usageMonth(),
      riskChecks: 2,
      activeUsers: 0,
      emails: 0,
    });
  });

  it("lets the last check through, then answers without a score", async () => {
    await used(RISK_CHECKS_PER_MONTH - 1);
    expect((await shop.check()).status).toBe("no_history");
    expect(await shop.check()).toEqual({
      id: null,
      score: null,
      status: "limit_reached",
      signals: [],
      history: "none",
      missing: [],
      modelVersion: null,
    });
    expect(await stored()).toHaveLength(1);
    expect((await usage()).riskChecks).toBe(RISK_CHECKS_PER_MONTH);
  });

  it("starts again with the month", async () => {
    await used(RISK_CHECKS_PER_MONTH, "2026-01");
    expect((await shop.check()).status).toBe("no_history");
  });

  it("still gives a repeated request its answer", async () => {
    const headers = { "Idempotency-Key": randomUUID() };
    await used(RISK_CHECKS_PER_MONTH - 1);
    const first = await shop.check({}, headers);
    expect(await shop.check({}, headers)).toEqual(first);
  });

  it("doesn't stop outcomes, failures or deletion", async () => {
    await used(RISK_CHECKS_PER_MONTH - 1);
    const { id } = await shop.check();
    const answers = [
      await shop.outcome(id, "completed"),
      await shop.post("/failures", { userId: "user_1" }),
      await shop.post("/users/delete", { userId: "user_1" }),
    ];
    expect(answers.map((r) => r.status)).toEqual([204, 204, 204]);
  });
});

describe("rate limits", () => {
  it("keep wrong passwords from using up the checks", async () => {
    process.env.RATE_LIMIT_DISABLED = "false";
    const sent = await Promise.all(
      Array.from({ length: 460 }, () =>
        shop.post(
          "/failures",
          { userId: "user_1" },
          { "x-forwarded-for": "198.51.100.77" }
        )
      )
    );
    const statuses = sent.map((r) => r.status);
    expect(statuses.filter((s) => s === 204).length).toBeGreaterThanOrEqual(
      400
    );
    expect(statuses).toContain(429);
    const check = await shop.check({}, { "x-forwarded-for": "198.51.100.77" });
    expect(check.status).toBe("no_history");
  });
});
