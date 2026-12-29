// Apps that call the API from their own server: the security log, the travel
// and velocity checks and the risk score must see the visitor's address (from
// X-SentinelAuth-Client-IP), or "unknown", never the server's own address.
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { and, asc, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { otpTokens, riskLogs, tenants, users } from "../db/schema/index.js";
import { backgroundWorkDone } from "../lib/background.js";
import { redis } from "../lib/redis.js";
import { generateOtp, hashPassword } from "../utils/crypto.js";
import { sendOtpEmail } from "../services/email.service.js";
import { getRiskScore } from "../services/risk.service.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const APP_EMAIL = "visitor-ip@sentineltest.com";
const USER = "visitor@example.com";
const PASSWORD = "SecurePassword!123";

// Real, locatable addresses: the server is in the US, visitors mostly are not.
const SERVER_US = "8.8.8.8";
const PAKISTAN = "39.32.0.1";
const BRITAIN = "81.2.69.142";
// In Pakistan too, but the data doesn't know the city.
const PAKISTAN_NO_CITY = "182.176.0.1";

let tenantId: string;
let userId: string;
let secret: string;
let publishable: string;

type Headers = Record<string, string>;

/** From the app's server, with or without its visitor's address. */
const viaServer = (visitor?: string, serverIp = SERVER_US): Headers => ({
  Authorization: `Bearer ${secret}`,
  "x-forwarded-for": serverIp,
  ...(visitor === undefined ? {} : { "X-SentinelAuth-Client-IP": visitor }),
});

const fromBrowser = (ip: string): Headers => ({
  Authorization: `Bearer ${publishable}`,
  Origin: "https://app.visitor-ip.test",
  "x-forwarded-for": ip,
});

const post = async (path: string, headers: Headers, body: unknown) =>
  app.fetch(
    new Request(`http://localhost/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );

const signIn = (headers: Headers, password = PASSWORD) =>
  post("/login", headers, { email: USER, password });

const events = (eventType: string) =>
  adminDb
    .select()
    .from(riskLogs)
    .where(
      and(eq(riskLogs.tenantId, tenantId), eq(riskLogs.eventType, eventType))
    )
    .orderBy(asc(riskLogs.createdAt));

const loggedAddresses = async (eventType: string) =>
  (await events(eventType)).map((e) => e.ipAddress);

/** Every login needs a code, so none of them resets the velocity check. */
const askForCodeEveryTime = () =>
  adminDb
    .update(tenants)
    .set({ settings: { riskThreshold: 0.1, failOpen: true } })
    .where(eq(tenants.id, tenantId));

const lastLoginWasAMinuteAgo = () =>
  adminDb
    .update(users)
    .set({ lastLoginAt: new Date(Date.now() - 60_000) })
    .where(eq(users.id, userId));

beforeAll(async () => {
  await cleanupTenants([APP_EMAIL]);
  const seeded = await seedTenant({ adminEmail: APP_EMAIL });
  tenantId = seeded.tenant.id;
  secret = seeded.rawSecret;
  publishable = seeded.publishableKey;
});

beforeEach(async () => {
  vi.mocked(getRiskScore).mockClear();
  await adminDb
    .update(tenants)
    .set({
      legacyKeysUntil: null,
      settings: { riskThreshold: 0.7, failOpen: true },
    })
    .where(eq(tenants.id, tenantId));
  await adminDb.delete(riskLogs).where(eq(riskLogs.tenantId, tenantId));
  await adminDb.delete(users).where(eq(users.tenantId, tenantId));
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email: USER,
      passwordHash: await hashPassword(PASSWORD),
      isVerified: true,
    })
    .returning({ id: users.id });
  userId = user.id;
  // Failed logins below would otherwise add up to a block across tests.
  const keys = await redis.keys("stuffing:*");
  if (keys.length > 0) await redis.del(...keys);
});

afterAll(async () => {
  await cleanupTenants([APP_EMAIL]);
});

describe("the security log", () => {
  it("shows the visitor's address for sign-in, failure, logout and password reset", async () => {
    const headers = viaServer(PAKISTAN);
    await signIn(headers, "wrong-password");
    const { data } = (await (await signIn(headers)).json()) as {
      data: { refreshToken: string };
    };
    await post("/logout", headers, { refreshToken: data.refreshToken });
    await post("/forgot-password", headers, { email: USER });
    await backgroundWorkDone();
    const { rawOtp, otpHash } = generateOtp();
    await adminDb
      .update(otpTokens)
      .set({ tokenHash: otpHash })
      .where(
        and(eq(otpTokens.userId, userId), eq(otpTokens.type, "password_reset"))
      );
    await post("/reset-password", headers, {
      email: USER,
      otp: rawOtp,
      newPassword: "AnotherSecure!456",
    });

    for (const event of [
      "login_failed",
      "login_success",
      "logout",
      "password_reset_requested",
      "password_reset_completed",
    ]) {
      expect(await loggedAddresses(event), event).toEqual([PAKISTAN]);
    }
    const [user] = await adminDb
      .select({ ip: users.lastLoginIp })
      .from(users)
      .where(eq(users.id, userId));
    expect(user.ip).toBe(PAKISTAN);
  });

  it("shows the visitor's address when a code finishes the sign-in", async () => {
    await askForCodeEveryTime();
    const headers = viaServer(PAKISTAN);
    const { data } = (await (await signIn(headers)).json()) as {
      data: { sessionChallenge: string };
    };
    const res = await post("/mfa/verify", headers, {
      sessionChallenge: data.sessionChallenge,
      code: vi.mocked(sendOtpEmail).mock.lastCall![1],
    });

    expect(res.status).toBe(200);
    expect(await loggedAddresses("mfa_success")).toEqual([PAKISTAN]);
  });

  it("shows no address when the server doesn't say whose login it is", async () => {
    await signIn(viaServer());
    expect(await loggedAddresses("login_success")).toEqual([null]);
  });

  it("ignores the header from a browser", async () => {
    await signIn({
      ...fromBrowser(BRITAIN),
      "X-SentinelAuth-Client-IP": PAKISTAN,
    });
    expect(await loggedAddresses("login_success")).toEqual([BRITAIN]);
  });

  it("ignores the header while the secret key may be public", async () => {
    await adminDb
      .update(tenants)
      .set({ legacyKeysUntil: new Date(Date.now() + 86_400_000) })
      .where(eq(tenants.id, tenantId));
    await signIn(viaServer(PAKISTAN, BRITAIN));
    expect(await loggedAddresses("login_success")).toEqual([BRITAIN]);
  });

  it("writes one address one way, whichever form the server sends", async () => {
    await signIn(viaServer(`::ffff:${PAKISTAN}`));
    await signIn(viaServer(` ${PAKISTAN} `));
    expect(await loggedAddresses("login_success")).toEqual([
      PAKISTAN,
      PAKISTAN,
    ]);
  });
});

describe("an address that can't be a visitor's", () => {
  // What a server sends when it reads its own proxy's address by mistake.
  it.each([
    "10.0.0.5",
    "172.20.0.3",
    "192.168.1.10",
    "127.0.0.1",
    "169.254.10.1",
    "100.64.0.7",
    "::1",
    "::ffff:10.0.0.5",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%eth0",
    "2001:db8::1%eth0",
    "unknown",
    "",
    `${PAKISTAN}, 10.0.0.5`,
  ])("counts as unknown: %j", async (address) => {
    const res = await signIn(viaServer(address));
    expect(res.status).toBe(200);
    expect(await loggedAddresses("login_success")).toEqual([null]);
  });

  it("doesn't block the whole app when it is sent for everyone", async () => {
    process.env.RATE_LIMIT_DISABLED = "false";
    try {
      const headers = viaServer("10.0.0.5");
      for (let i = 0; i < 20; i++) await signIn(headers, "wrong-password");
      expect((await signIn(headers)).status).toBe(200);
    } finally {
      delete process.env.RATE_LIMIT_DISABLED;
    }
  }, 20_000);
});

describe("location checks", () => {
  it("flags a visitor who jumps countries, though the server never moves", async () => {
    await signIn(viaServer(PAKISTAN));
    await lastLoginWasAMinuteAgo();
    await signIn(viaServer(BRITAIN));

    expect(await loggedAddresses("impossible_travel_detected")).toEqual([
      BRITAIN,
    ]);
    const [features] = vi.mocked(getRiskScore).mock.lastCall!;
    expect(features.ip_address).toBe(BRITAIN);
    expect(features.geo_velocity_kmh).toBeGreaterThan(900);
  });

  it.each([
    ["to", PAKISTAN, PAKISTAN_NO_CITY],
    ["from", PAKISTAN_NO_CITY, PAKISTAN],
  ])(
    "doesn't flag a switch %s an address known only by its country",
    async (_direction, before, now) => {
      await signIn(viaServer(before));
      await lastLoginWasAMinuteAgo();
      await signIn(viaServer(now));

      expect(await events("impossible_travel_detected")).toHaveLength(0);
      const [features] = vi.mocked(getRiskScore).mock.lastCall!;
      expect(features.ip_address).toBe(now);
      expect(features.geo_lat).not.toBeNull();
      expect(features.geo_velocity_kmh).toBe(0);
    }
  );

  it("flags a jump between countries though neither city is known", async () => {
    await signIn(viaServer(PAKISTAN_NO_CITY));
    await lastLoginWasAMinuteAgo();
    await signIn(viaServer(SERVER_US));

    expect(await loggedAddresses("impossible_travel_detected")).toEqual([
      SERVER_US,
    ]);
  });

  it("doesn't flag anyone because the app's servers are in several countries", async () => {
    await signIn(viaServer(undefined, SERVER_US));
    await lastLoginWasAMinuteAgo();
    await signIn(viaServer(undefined, PAKISTAN));

    expect(await events("impossible_travel_detected")).toHaveLength(0);
    const [features] = vi.mocked(getRiskScore).mock.lastCall!;
    expect(features.geo_lat).toBeNull();
    expect(features.geo_velocity_kmh).toBe(0);
  });

  it("doesn't flag users when an app starts sending the header", async () => {
    await askForCodeEveryTime();
    for (const server of [SERVER_US, BRITAIN, "1.1.1.1"]) {
      await signIn(viaServer(undefined, server));
    }
    await lastLoginWasAMinuteAgo();
    await signIn(viaServer(PAKISTAN));

    expect(await events("impossible_travel_detected")).toHaveLength(0);
    expect(await events("velocity_anomaly_detected")).toHaveLength(0);
  });
});

describe("the check for one account used from many addresses", () => {
  const FIVE = [SERVER_US, "8.8.4.4", "1.1.1.1", BRITAIN, "9.9.9.9"];

  beforeEach(askForCodeEveryTime);

  it("ignores how many servers the app has", async () => {
    for (const server of FIVE) await signIn(viaServer(undefined, server));
    for (const server of FIVE) await signIn(viaServer(PAKISTAN, server));
    expect(await events("velocity_anomaly_detected")).toHaveLength(0);
  });

  it("notices many visitors on one account, though the server is the same", async () => {
    for (const visitor of FIVE) await signIn(viaServer(visitor));
    expect(await events("velocity_anomaly_detected")).not.toHaveLength(0);
  });
});
