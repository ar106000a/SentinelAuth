// What a script can't do to us: guess dashboard passwords without end, or have
// us email thousands of strangers by signing them up.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { and, eq, like } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { otpTokens, tenants, users } from "../db/schema/index.js";
import { redis } from "../lib/redis.js";
import {
  CUSTOMER_SIGN_UP_RATE_LIMIT,
  SIGN_UP_RATE_LIMITS,
} from "../lib/rate-limiter.js";
import { generateOtp, hashPassword, sha256 } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

// 20 password checks in a row take a while on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const OWNER = "abuse-limits@sentineltest.com";
const OTHER_OWNER = "abuse-limits-other@sentineltest.com";
const UNVERIFIED_OWNER = "abuse-limits-unverified@sentineltest.com";
const ORIGIN = "https://app.abuse-limits.test";
const PASSWORD = "SecurePassword!123";
const ATTACKER = "198.51.100.20";
const ELSEWHERE = "198.51.100.99";
const WRONG_PASSWORDS_BEFORE_BLOCK = 20;
const WRONG_CODES_BEFORE_BLOCK = 20;

let appId: string;
let publishable: string;
let secret: string;

async function post(
  path: string,
  headers: Record<string, string>,
  body: unknown
): Promise<Response> {
  return app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );
}

const dashboardLogin = (ip: string, adminEmail = OWNER, password = PASSWORD) =>
  post("/dashboard/login", { "x-forwarded-for": ip }, { adminEmail, password });

async function guessDashboardPassword(times: number, ip = ATTACKER) {
  for (let i = 0; i < times; i++) {
    await dashboardLogin(ip, OWNER, `WrongPassword!${i}`);
  }
}

const fromBrowser = (ip: string) => ({
  Authorization: `Bearer ${publishable}`,
  Origin: ORIGIN,
  "x-forwarded-for": ip,
});

// An empty body is refused before anything is stored or emailed, but still
// counts: it is the cheapest way to fill a limit in a test.
const emptySignUp = (headers: Record<string, string>) =>
  post("/api/auth/register", headers, {});
const emptyCustomerSignUp = (ip: string) =>
  post("/tenants/register", { "x-forwarded-for": ip }, {});

/** Someone who just signed up; returns the code they were emailed. */
async function unverifiedUser(email: string): Promise<string> {
  const [user] = await adminDb
    .insert(users)
    .values({ tenantId: appId, email, isVerified: false })
    .returning({ id: users.id });
  let rawOtp: string, otpHash: string;
  do ({ rawOtp, otpHash } = generateOtp());
  while (rawOtp === "123456");
  await adminDb.insert(otpTokens).values({
    tenantId: appId,
    userId: user.id,
    tokenHash: otpHash,
    type: "email_verification",
    expiresAt: new Date(Date.now() + 600_000),
  });
  return rawOtp;
}

/** A sign-in that waits for its code; returns its challenge. */
async function startedSignIn(i: number): Promise<string> {
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId: appId,
      email: `waiting${i}@abuse-limits.test`,
      isVerified: true,
    })
    .returning({ id: users.id });
  const challenge = `challenge-${i}`.padEnd(64, "0");
  await adminDb.insert(otpTokens).values({
    tenantId: appId,
    userId: user.id,
    tokenHash: sha256(challenge),
    type: "mfa_challenge",
    expiresAt: new Date(Date.now() + 300_000),
  });
  return challenge;
}

/** Leaves `left` requests in a limit's bucket, as if the rest were just used. */
async function drain(key: string, left: number) {
  await redis.hset(key, {
    tokens: String(left),
    last_refill: String(Date.now() / 1000),
  });
}

beforeAll(async () => {
  const seeded = await seedTenant({ adminEmail: OWNER });
  await seedTenant({ adminEmail: OTHER_OWNER });
  await seedTenant({ adminEmail: UNVERIFIED_OWNER });
  appId = seeded.tenant.id;
  publishable = seeded.publishableKey;
  secret = seeded.rawSecret;
  const passwordHash = await hashPassword(PASSWORD);
  for (const email of [OWNER, OTHER_OWNER]) {
    await adminDb
      .update(tenants)
      .set({ passwordHash, isVerified: true })
      .where(eq(tenants.adminEmail, email));
  }
  await adminDb
    .update(tenants)
    .set({ passwordHash, isVerified: false })
    .where(eq(tenants.adminEmail, UNVERIFIED_OWNER));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await cleanupTenants([OWNER, OTHER_OWNER, UNVERIFIED_OWNER]);
});

beforeEach(async () => {
  vi.stubEnv("RATE_LIMIT_DISABLED", "false");
  vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
  await redis.flushdb();
});

describe("guessing a dashboard password", () => {
  it("blocks the address after 20 wrong passwords, even for the right one", async () => {
    await guessDashboardPassword(WRONG_PASSWORDS_BEFORE_BLOCK);
    const res = await dashboardLogin(ATTACKER);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(25 * 60);
  });

  it("does not lock the owner out: they sign in from their own address", async () => {
    await guessDashboardPassword(WRONG_PASSWORDS_BEFORE_BLOCK);
    expect((await dashboardLogin(ELSEWHERE)).status).toBe(200);
  });

  it("counts guesses at emails that have no account", async () => {
    for (let i = 0; i < WRONG_PASSWORDS_BEFORE_BLOCK; i++) {
      await dashboardLogin(ATTACKER, `nobody${i}@sentineltest.com`, "Wrong!1");
    }
    expect((await dashboardLogin(ATTACKER)).status).toBe(429);
  });

  it("forgives an owner's own typos once they sign in", async () => {
    await guessDashboardPassword(WRONG_PASSWORDS_BEFORE_BLOCK - 1);
    expect((await dashboardLogin(ATTACKER)).status).toBe(200);
    await guessDashboardPassword(1);
    expect((await dashboardLogin(ATTACKER)).status).toBe(200);
  });

  it("does not let an attacker start over by signing in to their own account", async () => {
    await guessDashboardPassword(WRONG_PASSWORDS_BEFORE_BLOCK - 1);
    expect((await dashboardLogin(ATTACKER, OTHER_OWNER)).status).toBe(200);
    await guessDashboardPassword(1);
    expect((await dashboardLogin(ATTACKER, OTHER_OWNER)).status).toBe(429);
  });

  it("does not count someone who still has to confirm their email", async () => {
    for (let i = 0; i < WRONG_PASSWORDS_BEFORE_BLOCK; i++) {
      await dashboardLogin(ATTACKER, UNVERIFIED_OWNER);
    }
    expect((await dashboardLogin(ATTACKER)).status).toBe(200);
  });

  it("is counted apart from sign-ins to customers' apps", async () => {
    await guessDashboardPassword(WRONG_PASSWORDS_BEFORE_BLOCK);
    const res = await post("/api/auth/login", fromBrowser(ATTACKER), {
      email: "someone@example.com",
      password: PASSWORD,
    });
    expect(res.status).toBe(401);
  });
});

describe("an IPv6 connection, which has endless addresses", () => {
  const address = (network: number, i: number) =>
    `2001:db8:0:${network}::${(i + 1).toString(16)}`;

  it("is one source for wrong passwords", async () => {
    for (let i = 0; i < WRONG_PASSWORDS_BEFORE_BLOCK; i++) {
      await dashboardLogin(address(1, i), OWNER, `WrongPassword!${i}`);
    }
    expect((await dashboardLogin(address(1, 99))).status).toBe(429);
    expect((await dashboardLogin(address(2, 99))).status).toBe(200);
  });

  it("is one source for the limits on requests", async () => {
    await emptySignUp(fromBrowser(address(1, 0)));
    const [key] = await redis.keys("ratelimit:ip:signup:*");
    await drain(key, 0);

    expect((await emptySignUp(fromBrowser(address(1, 7)))).status).toBe(429);
    expect((await emptySignUp(fromBrowser(address(2, 7)))).status).toBe(400);
  });
});

describe("trying codes on many accounts", () => {
  const code = "123456";
  const newPassword = PASSWORD;
  const toDashboard = (ip: string) => ({ "x-forwarded-for": ip });
  const enterCode = {
    "an app's sign-up code": (ip: string, email: string) =>
      post("/api/auth/verify-email", fromBrowser(ip), { email, otp: code }),
    "an app's reset code": (ip: string, email: string) =>
      post("/api/auth/reset-password", fromBrowser(ip), {
        email,
        otp: code,
        newPassword,
      }),
    "an app's two-factor code": (ip: string, challenge: string) =>
      post("/api/auth/mfa/verify", fromBrowser(ip), {
        sessionChallenge: challenge.padEnd(64, "0"),
        code,
      }),
    "a customer's sign-up code": (ip: string, adminEmail: string) =>
      post("/tenants/verify-email", toDashboard(ip), { adminEmail, otp: code }),
    "a customer's reset code": (ip: string, adminEmail: string) =>
      post("/tenants/reset-password", toDashboard(ip), {
        adminEmail,
        otp: code,
        newPassword,
      }),
  };
  const nobody = (i: number) => `nobody${i}@abuse-limits.test`;

  it.each(Object.entries(enterCode))(
    "blocks the address after 20 wrong ones: %s",
    async (_name, enter) => {
      for (let i = 0; i < WRONG_CODES_BEFORE_BLOCK; i++) {
        expect((await enter(ATTACKER, nobody(i))).status).toBe(401);
      }

      expect((await enter(ATTACKER, nobody(99))).status).toBe(429);
      expect((await enter(ELSEWHERE, nobody(99))).status).toBe(401);
    }
  );

  it("counts the last try on a sign-in too", async () => {
    const challenges = await Promise.all([0, 1, 2, 3].map(startedSignIn));
    for (const challenge of challenges) {
      for (let i = 0; i < 5; i++) {
        await enterCode["an app's two-factor code"](ATTACKER, challenge);
      }
    }
    const res = await enterCode["an app's two-factor code"](ATTACKER, "x");
    expect(res.status).toBe(429);
  });

  it("isn't forgiven for asking for another code", async () => {
    const challenge = await startedSignIn(4);
    for (let i = 0; i < 4; i++) {
      await enterCode["an app's two-factor code"](ATTACKER, challenge);
    }
    const sent = await post("/api/auth/mfa/resend", fromBrowser(ATTACKER), {
      sessionChallenge: challenge,
    });
    expect(sent.status).toBe(200);
    for (let i = 4; i < WRONG_CODES_BEFORE_BLOCK; i++) {
      await enterCode["an app's sign-up code"](ATTACKER, nobody(i));
    }
    const res = await enterCode["an app's sign-up code"](ATTACKER, nobody(99));
    expect(res.status).toBe(429);
  });

  it("is counted apart from passwords, which people reset when they forget", async () => {
    await guessDashboardPassword(WRONG_PASSWORDS_BEFORE_BLOCK);
    const res = await enterCode["a customer's reset code"](ATTACKER, OWNER);
    expect(res.status).toBe(401);
  });

  it("forgives someone's own typos once their code is right", async () => {
    const enter = enterCode["an app's sign-up code"];
    const email = "typist@abuse-limits.test";
    for (let i = 0; i < WRONG_CODES_BEFORE_BLOCK - 5; i++) {
      await enter(ATTACKER, nobody(i));
    }
    const rightCode = await unverifiedUser(email);
    for (let i = 0; i < 4; i++) await enter(ATTACKER, email);
    const right = { email, otp: rightCode };
    const res = await post(
      "/api/auth/verify-email",
      fromBrowser(ATTACKER),
      right
    );
    expect(res.status).toBe(200);

    await enter(ATTACKER, nobody(98));
    expect((await enter(ATTACKER, nobody(99))).status).toBe(401);
  });
});

describe("signing up in bulk", () => {
  const ipKey = (ip: string) => `ratelimit:ip:signup:${ip}`;

  it("stops one address, and leaves other addresses alone", async () => {
    await emptySignUp(fromBrowser(ATTACKER));
    await drain(ipKey(ATTACKER), 1);
    expect((await emptySignUp(fromBrowser(ATTACKER))).status).toBe(400);

    const res = await post("/api/auth/register", fromBrowser(ATTACKER), {
      email: "bulk1@abuse-limits.test",
      password: PASSWORD,
    });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    const stored = await adminDb
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.tenantId, appId),
          like(users.email, "bulk%@abuse-limits.test")
        )
      );
    expect(stored).toHaveLength(0);

    expect((await emptySignUp(fromBrowser(ELSEWHERE))).status).toBe(400);
  });

  it("lets a class or an office sign up from one shared address", () => {
    expect(SIGN_UP_RATE_LIMITS.ip.maxTokens).toBeGreaterThanOrEqual(100);
  });

  it("stops an app at its own limit, whoever is signing up", async () => {
    await emptySignUp(fromBrowser(ATTACKER));
    await drain(`ratelimit:tenant:signup:${appId}`, 0);
    expect((await emptySignUp(fromBrowser(ELSEWHERE))).status).toBe(429);
  });

  it("holds an app's own server to the app's limit, not to one address's", async () => {
    const fromServer = {
      Authorization: `Bearer ${secret}`,
      "x-forwarded-for": "203.0.113.10",
    };
    await emptySignUp(fromServer);
    expect(await redis.exists(ipKey("203.0.113.10"))).toBe(0);
    await drain(`ratelimit:tenant:signup:${appId}`, 0);
    expect((await emptySignUp(fromServer)).status).toBe(429);
  });

  it("does not stop people who already have an account", async () => {
    await emptySignUp(fromBrowser(ATTACKER));
    await drain(ipKey(ATTACKER), 0);
    const res = await post("/api/auth/login", fromBrowser(ATTACKER), {
      email: "someone@example.com",
      password: PASSWORD,
    });
    expect(res.status).toBe(401);
  });

  it("stops one address from creating many SentinelAuth accounts", async () => {
    for (let i = 0; i < CUSTOMER_SIGN_UP_RATE_LIMIT.maxTokens; i++) {
      expect((await emptyCustomerSignUp(ATTACKER)).status).toBe(400);
    }
    expect((await emptyCustomerSignUp(ATTACKER)).status).toBe(429);
    expect((await emptyCustomerSignUp(ELSEWHERE)).status).toBe(400);
    expect((await dashboardLogin(ATTACKER)).status).toBe(200);
  });
});
