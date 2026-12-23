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
import { tenants, users } from "../db/schema/index.js";
import { redis } from "../lib/redis.js";
import {
  CUSTOMER_SIGN_UP_RATE_LIMIT,
  SIGN_UP_RATE_LIMITS,
} from "../lib/rate-limiter.js";
import { hashPassword } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const OWNER = "abuse-limits@sentineltest.com";
const OTHER_OWNER = "abuse-limits-other@sentineltest.com";
const UNVERIFIED_OWNER = "abuse-limits-unverified@sentineltest.com";
const ORIGIN = "https://app.abuse-limits.test";
const PASSWORD = "SecurePassword!123";
const ATTACKER = "198.51.100.20";
const ELSEWHERE = "198.51.100.99";
const WRONG_PASSWORDS_BEFORE_BLOCK = 20;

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
