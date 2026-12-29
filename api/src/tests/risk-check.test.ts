// The risk check API: an app with its own login asks for a score.
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import axios, { AxiosError } from "axios";
import { and, eq } from "drizzle-orm";
import { adminDb } from "../db/index.js";
import { riskChecks, tenants } from "../db/schema/index.js";
import { redis } from "../lib/redis.js";
import type { LoginFeatureVector } from "../services/risk.service.js";
import { cleanupTenants } from "./utils/seed.js";
import {
  BRITAIN,
  DAY,
  HOUR,
  PAKISTAN,
  riskApp,
  type RiskApp,
} from "./utils/risk-check.js";

// The setup file replaces it for every test; here only the engine is replaced.
vi.unmock("../services/risk.service.js");

const PHONE = "phone-0123456789abcdef";
const emails: string[] = [];
let shop: RiskApp;
let engine: ReturnType<typeof vi.spyOn>;

const engineSays = (risk_score: number, model_version = "xgboost-test") =>
  engine.mockResolvedValue({
    status: 200,
    data: { risk_score, model_version },
  });
/** What the engine was asked last. */
const asked = () => engine.mock.lastCall![1] as LoginFeatureVector;

const rows = (on = shop) =>
  adminDb.select().from(riskChecks).where(eq(riskChecks.tenantId, on.id));

async function newApp() {
  const created = await riskApp();
  emails.push(created.adminEmail);
  return created;
}

beforeEach(async () => {
  engine = vi.spyOn(axios, "post");
  engineSays(0.1);
  shop = await newApp();
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => cleanupTenants(emails));

describe("a check", () => {
  it("answers with the engine's score once the user has a history", async () => {
    await shop.usualSignIns(1);
    engineSays(0.42);
    expect(await shop.check()).toEqual({
      id: expect.any(String),
      score: 0.42,
      status: "scored",
      signals: [],
      history: "short",
      missing: [],
      modelVersion: "xgboost-test",
    });
  });

  it("has no score for a first sign-in, and doesn't ask the engine", async () => {
    expect(await shop.check()).toMatchObject({
      id: expect.any(String),
      score: null,
      status: "no_history",
      history: "none",
      signals: [],
      modelVersion: null,
    });
    expect(engine).not.toHaveBeenCalled();
  });

  it("says that a user has enough history after ten sign-ins", async () => {
    await shop.usualSignIns(9);
    expect((await shop.check({ completed: true })).history).toBe("short");
    expect((await shop.check()).history).toBe("enough");
  });

  it.each([
    ["is unreachable", () => engine.mockRejectedValue(new Error("refused"))],
    [
      "is too slow",
      () => engine.mockRejectedValue(new AxiosError("t", "ECONNABORTED")),
    ],
    ["runs without its model", () => engineSays(0.3, "placeholder-v0")],
  ])("has no score when the engine %s", async (_, breaks) => {
    await shop.usualSignIns(1);
    breaks();
    expect(await shop.check({ deviceId: PHONE })).toMatchObject({
      score: null,
      status: "engine_unavailable",
      signals: ["new_device"],
      modelVersion: null,
    });
  });

  it("waits one second for the engine at most", async () => {
    await shop.usualSignIns(1);
    await shop.check();
    expect(engine.mock.lastCall![2]).toMatchObject({ timeout: 1000 });
  });

  it("stores the device id only as a hash", async () => {
    await shop.check({ deviceId: PHONE });
    expect(JSON.stringify(await rows())).not.toContain(PHONE);
  });
});

describe("what the engine is asked", () => {
  it("compares with the user's own sign-ins", async () => {
    await shop.usualSignIns(10);
    await shop.check();
    expect(asked()).toMatchObject({
      is_new_device: 0,
      hour_frequency_score: 1,
      geo_velocity_kmh: 0,
      velocity_anomaly: 0,
      recent_failed_attempts: 0,
      login_hour: new Date().getUTCHours(),
    });
    expect(asked().days_since_last_login).toBeCloseTo(1, 1);
    expect(asked().fingerprint).toBeTruthy();
    expect(asked().geo_lat).not.toBeNull();
  });

  it("sees a new device, a jump between countries and an unusual hour", async () => {
    await shop.usualSignIns(10);
    await shop.timePasses(-DAY + 5 * HOUR);
    const answer = await shop.check({ deviceId: PHONE, ip: BRITAIN });
    expect(asked().is_new_device).toBe(1);
    expect(asked().geo_velocity_kmh).toBeGreaterThan(900);
    expect(asked().hour_frequency_score).toBe(0);
    expect(answer.signals.sort()).toEqual([
      "impossible_travel",
      "new_device",
      "unusual_hour",
    ]);
  });

  // Known only by their country: the data has no city for them.
  const SOMEWHERE_IN_PAKISTAN = "182.176.0.1";
  const SOMEWHERE_IN_THE_US = "8.8.8.8";

  it.each([
    ["to", PAKISTAN, SOMEWHERE_IN_PAKISTAN],
    ["from", SOMEWHERE_IN_PAKISTAN, PAKISTAN],
  ])(
    "sees no travel %s an address known only by the same country",
    async (_direction, before, now) => {
      await shop.check({ ip: before, completed: true });
      await shop.timePasses(5 * 60 * 1000);
      expect(await shop.check({ ip: now })).toMatchObject({
        status: "scored",
        signals: [],
        missing: [],
      });
      expect(asked().geo_velocity_kmh).toBe(0);
      expect(asked().geo_lat).not.toBeNull();
    }
  );

  it("sees travel between two countries though neither city is known", async () => {
    await shop.check({ ip: SOMEWHERE_IN_PAKISTAN, completed: true });
    await shop.timePasses(5 * 60 * 1000);
    expect((await shop.check({ ip: SOMEWHERE_IN_THE_US })).signals).toEqual([
      "impossible_travel",
    ]);
  });

  it("doesn't call an hour unusual before the user has ten sign-ins", async () => {
    await shop.usualSignIns(9);
    await shop.timePasses(5 * HOUR);
    expect((await shop.check()).signals).toEqual([]);
  });

  it("sees a user who was away for more than 30 days", async () => {
    await shop.usualSignIns(1);
    await shop.timePasses(31 * DAY);
    expect((await shop.check()).signals).toEqual(["long_inactive"]);
  });

  it("sees more than three addresses within five minutes", async () => {
    await shop.usualSignIns(1);
    for (const n of [1, 2, 3]) await shop.check({ ip: `39.32.0.${n}` });
    expect((await shop.check({ ip: "39.32.0.4" })).signals).toEqual([
      "many_addresses",
    ]);
  });

  it("counts the changing IPv6 addresses of one phone as one", async () => {
    await shop.usualSignIns(1, { ip: "2a00:23c5:1:1::1" });
    for (let i = 2; i < 7; i++) {
      const answer = await shop.check({ ip: `2a00:23c5:1:1::${i}` });
      expect(answer.signals).toEqual([]);
    }
  });

  it.each(["10.0.0.5", "127.0.0.1", "::1", "203.0.113.42"])(
    "says that the location is missing for %s",
    async (ip) => {
      await shop.usualSignIns(1);
      const answer = await shop.check({ ip });
      expect(answer).toMatchObject({
        status: "scored",
        missing: ["location"],
        signals: [],
      });
      expect(asked()).toMatchObject({ geo_lat: null, geo_velocity_kmh: 0 });
    }
  );
});

describe("wrong passwords", () => {
  const typos = async (count: number, userId: unknown = "user_1") => {
    for (let i = 0; i < count; i++) {
      const res = await shop.post("/failures", { userId });
      expect(res.status).toBe(204);
    }
  };

  it("are counted for the user's next check, and stored nowhere", async () => {
    await shop.usualSignIns(1);
    const before = (await rows()).length;
    await typos(4);
    await typos(2, "someone_else");
    expect(await rows()).toHaveLength(before);
    expect((await shop.check()).signals).toEqual(["failed_attempts"]);
    expect(asked().recent_failed_attempts).toBe(4);
  });

  it("don't show as a signal below three", async () => {
    await shop.usualSignIns(1);
    await typos(2);
    expect((await shop.check()).signals).toEqual([]);
    expect(asked().recent_failed_attempts).toBe(2);
  });

  it("are forgotten after an hour", async () => {
    await typos(1);
    const keys = await redis.keys(`risk_failures:${shop.id}:*`);
    expect(keys).toHaveLength(1);
    expect(await redis.ttl(keys[0])).toBeLessThanOrEqual(3600);
    expect(await redis.ttl(keys[0])).toBeGreaterThan(3500);
    // One entry from 61 minutes ago, one from now.
    await redis.zadd(keys[0], Date.now() - 61 * 60 * 1000, "old");
    await shop.usualSignIns(1);
    await shop.check();
    expect(asked().recent_failed_attempts).toBe(1);
  });
});

describe("what a user's history is made of", () => {
  const isNew = async (deviceId: string) =>
    (await shop.check({ deviceId })).signals.includes("new_device");

  it("learns from a completed sign-in with a normal score", async () => {
    await shop.usualSignIns(1);
    engineSays(0.69);
    await shop.check({ deviceId: PHONE, completed: true });
    expect(await isNew(PHONE)).toBe(false);
  });

  it("learns nothing until the outcome is known", async () => {
    await shop.usualSignIns(1);
    const { id } = await shop.check({ deviceId: PHONE });
    expect(await isNew(PHONE)).toBe(true);
    expect((await shop.outcome(id, "completed")).status).toBe(204);
    expect(await isNew(PHONE)).toBe(false);
  });

  it("learns nothing from a risky sign-in that nobody confirmed", async () => {
    await shop.usualSignIns(1);
    engineSays(0.7);
    await shop.check({ deviceId: PHONE, completed: true });
    expect(await isNew(PHONE)).toBe(true);
  });

  it("learns from a risky sign-in that the user confirmed", async () => {
    await shop.usualSignIns(1);
    engineSays(0.98);
    const { id } = await shop.check({ deviceId: PHONE });
    await shop.outcome(id, "challenge_passed");
    expect(await isNew(PHONE)).toBe(false);
  });

  it("learns when the confirmation comes days after the sign-in", async () => {
    await shop.usualSignIns(1);
    engineSays(0.98);
    const { id } = await shop.check({ deviceId: PHONE, completed: true });
    await shop.timePasses(3 * DAY);
    expect((await shop.outcome(id, "challenge_passed")).status).toBe(204);
    expect(await isNew(PHONE)).toBe(false);
  });

  it("learns nothing from a failed challenge", async () => {
    await shop.usualSignIns(1);
    const { id } = await shop.check({ deviceId: PHONE });
    await shop.outcome(id, "challenge_failed");
    expect(await isNew(PHONE)).toBe(true);
  });

  it("learns while the engine is down", async () => {
    await shop.usualSignIns(1);
    engine.mockRejectedValue(new Error("refused"));
    await shop.check({ deviceId: PHONE, completed: true });
    expect(await isNew(PHONE)).toBe(false);
  });

  it("forgets the device of a takeover, and only that one", async () => {
    await shop.usualSignIns(1);
    await shop.check({ deviceId: PHONE, completed: true });
    const { id } = await shop.check({ deviceId: PHONE, completed: true });
    expect((await shop.outcome(id, "account_takeover")).status).toBe(204);
    expect(await isNew(PHONE)).toBe(true);
    expect(await isNew("laptop-0123456789abcdef")).toBe(false);
  });

  it("ends 'many addresses' with a confirmed sign-in", async () => {
    await shop.usualSignIns(1);
    for (const n of [1, 2, 3]) await shop.check({ ip: `39.32.0.${n}` });
    const { id, signals } = await shop.check({ ip: "39.32.0.4" });
    expect(signals).toEqual(["many_addresses"]);
    await shop.outcome(id, "challenge_passed");
    expect((await shop.check()).signals).toEqual([]);
  });
});

describe("outcomes", () => {
  const all = [
    "completed",
    "challenge_passed",
    "challenge_failed",
    "account_takeover",
  ];

  it.each([
    ["completed", ["completed", "challenge_passed", "account_takeover"]],
    [
      "challenge_failed",
      ["challenge_failed", "challenge_passed", "account_takeover"],
    ],
    ["challenge_passed", ["challenge_passed", "account_takeover"]],
    ["account_takeover", ["account_takeover"]],
  ])("after %s only %j are accepted", async (first, accepted) => {
    for (const second of all) {
      const { id } = await shop.check();
      expect((await shop.outcome(id, first)).status).toBe(204);
      const expected = accepted.includes(second) ? 204 : 409;
      expect([second, (await shop.outcome(id, second)).status]).toEqual([
        second,
        expected,
      ]);
    }
  });

  it("are accepted for 7 days, a takeover for longer", async () => {
    const { id } = await shop.check();
    await shop.timePasses(8 * DAY);
    const late = await shop.outcome(id, "challenge_passed");
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({
      error: { code: "OUTCOME_TOO_LATE" },
    });
    expect((await shop.outcome(id, "account_takeover")).status).toBe(204);
  });

  it("don't contradict each other when two arrive at once", async () => {
    const { id } = await shop.check();
    const answers = await Promise.all([
      shop.outcome(id, "completed"),
      shop.outcome(id, "challenge_failed"),
    ]);
    expect(answers.map((r) => r.status).sort()).toEqual([204, 409]);
  });

  it.each([randomUUID(), "not-an-id"])("answer 404 for %s", async (id) => {
    expect((await shop.outcome(id, "completed")).status).toBe(404);
  });

  it("refuse an unknown word", async () => {
    const { id } = await shop.check();
    expect((await shop.outcome(id, "fine")).status).toBe(400);
  });
});

describe("a repeated request", () => {
  const key = () => ({ "Idempotency-Key": randomUUID() });

  it("gets the first answer and counts once", async () => {
    await shop.usualSignIns(1);
    const headers = key();
    engineSays(0.2);
    const first = await shop.check({ completed: true }, headers);
    engineSays(0.9);
    expect(await shop.check({ completed: true }, headers)).toEqual(first);
    expect(await rows()).toHaveLength(2);
  });

  it("counts once when both arrive together", async () => {
    const headers = key();
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => shop.check({}, headers))
    );
    expect(new Set(answers.map((a) => a.id)).size).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it("is no repeat in another app", async () => {
    const other = await newApp();
    const headers = key();
    const mine = await shop.check({}, headers);
    expect((await other.check({}, headers)).id).not.toBe(mine.id);
  });

  it("refuses a key that is too long", async () => {
    const res = await shop.post(
      "/checks",
      { userId: "u", deviceId: PHONE, ip: PAKISTAN },
      { "Idempotency-Key": "k".repeat(129) }
    );
    expect(res.status).toBe(400);
  });
});

describe("fields", () => {
  it.each([
    ["no userId", { userId: undefined }],
    ["an empty userId", { userId: "" }],
    ["an email as userId", { userId: "ann@example.com" }],
    ["a userId that is too long", { userId: "u".repeat(129) }],
    ["a userId with a fraction", { userId: 1.5 }],
    ["a userId past the safe range", { userId: 2 ** 60 }],
    ["a userId with a null character", { userId: "a\u0000b" }],
    ["no deviceId", { deviceId: undefined }],
    ["null as deviceId", { deviceId: null }],
    ["a short deviceId", { deviceId: "web" }],
    ["no ip", { ip: undefined }],
    ["an ip that is none", { ip: "unknown" }],
    ["a list of addresses", { ip: `${PAKISTAN}, 10.0.0.1` }],
    ["completed as text", { completed: "yes" }],
  ])("refuses %s", async (_, fields) => {
    const res = await shop.post("/checks", {
      userId: "user_1",
      deviceId: PHONE,
      ip: PAKISTAN,
      ...fields,
    });
    expect(res.status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it("takes a number and the same digits as text for one user", async () => {
    await shop.check({ userId: 42, completed: true });
    expect((await shop.check({ userId: "42" })).history).toBe("short");
  });

  it.each(["auth0|5f7c", "o'brien", "ユーザー", "a/b?c=d", "%_"])(
    "keeps %s apart from other users",
    async (userId) => {
      await shop.check({ userId, completed: true });
      expect((await shop.check({ userId })).history).toBe("short");
      expect((await shop.check({ userId: "x" })).history).toBe("none");
    }
  );

  it("takes an IPv4 address written as IPv6", async () => {
    expect((await shop.check({ ip: `::ffff:${PAKISTAN}` })).missing).toEqual(
      []
    );
    expect((await rows())[0].ipAddress).toBe(PAKISTAN);
  });

  it("cuts a long user agent and drops control characters", async () => {
    await shop.check({ userAgent: `a\u0000${"b".repeat(600)}` });
    expect((await rows())[0].userAgent).toBe(`a${"b".repeat(511)}`);
  });
});

describe("keys", () => {
  const body = { userId: "user_1", deviceId: PHONE, ip: PAKISTAN };
  const paths = ["/checks", "/failures", "/users/delete"];

  it.each(paths)("%s refuses the publishable key", async (path) => {
    const res = await shop.post(path, body, {
      Authorization: `Bearer ${shop.publishable}`,
      Origin: "https://shop.example.com",
    });
    expect(res.status).toBe(403);
    expect(await rows()).toHaveLength(0);
  });

  it("refuses the secret key in a browser", async () => {
    const res = await shop.post("/checks", body, {
      Origin: "https://shop.example.com",
    });
    expect(res.status).toBe(403);
  });

  it("refuses a secret key that may still be public", async () => {
    await adminDb
      .update(tenants)
      .set({ legacyKeysUntil: new Date(Date.now() + DAY) })
      .where(eq(tenants.id, shop.id));
    const res = await shop.post("/checks", body);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: { code: "SECRET_KEY_REQUIRED" },
    });
  });
});

describe("two apps", () => {
  it("share nothing, also for the same user id", async () => {
    const other = await newApp();
    await shop.usualSignIns(1);
    await shop.post("/failures", { userId: "user_1" });
    expect((await other.check()).history).toBe("none");
  });

  it("can't report on each other's checks", async () => {
    const other = await newApp();
    const { id } = await shop.check();
    expect((await other.outcome(id, "completed")).status).toBe(404);
    expect((await rows())[0].outcome).toBeNull();
  });

  it("can't delete each other's users", async () => {
    const other = await newApp();
    await shop.check();
    await other.post("/users/delete", { userId: "user_1" });
    expect(await rows()).toHaveLength(1);
  });
});

describe("deleting a user", () => {
  it("leaves nothing in the database or in Redis", async () => {
    await shop.usualSignIns(1);
    await shop.check({ userId: "user_2" });
    await shop.post("/failures", { userId: "user_1" });
    const res = await shop.post("/users/delete", { userId: "user_1" });
    expect(res.status).toBe(204);

    const left = await adminDb
      .select()
      .from(riskChecks)
      .where(
        and(eq(riskChecks.tenantId, shop.id), eq(riskChecks.userId, "user_1"))
      );
    expect(left).toEqual([]);
    expect(await rows()).toHaveLength(1);
    expect(await redis.keys(`risk_failures:${shop.id}:*`)).toEqual([]);
    expect(await redis.keys(`velocity:${shop.id}:*`)).toHaveLength(1);
  });

  it("answers the same for an unknown user", async () => {
    const res = await shop.post("/users/delete", { userId: "nobody" });
    expect(res.status).toBe(204);
  });
});
