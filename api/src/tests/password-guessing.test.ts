// What protects a password is how many can be tried. The limits per address
// (credential-stuffing.ts) don't stop someone who keeps changing address, so
// wrong passwords are also counted per login, wherever they come from.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "crypto";
import { eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { tenants, users } from "../db/schema/index.js";
import { backgroundWorkDone } from "../lib/background.js";
import { redis } from "../lib/redis.js";
import { sendOtpEmail } from "../services/email.service.js";
import { gdprDeleteUser } from "../services/user-management.service.js";
import { hashPassword } from "../utils/crypto.js";
import { browserHeaders, cleanupTenants, seedTenant } from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

// Real hashes are slow on purpose, and these tests check a thousand passwords.
vi.mock("argon2", async (importOriginal) => {
  const { default: argon2 } = await importOriginal<{
    default: typeof import("argon2");
  }>();
  const hash = (password: string) =>
    argon2.hash(password, { memoryCost: 1024, timeCost: 2 });
  return { default: { ...argon2, hash } };
});

const PASSWORD = "SecurePassword!123";
const NEW_PASSWORD = "AnotherSecure!456";
const WRONG_PASSWORDS_ALLOWED = 100;

const run = randomUUID();
const APP = `password-guessing-${run}@sentineltest.com`;
const owners = [APP];

let tenantId: string;
let passwordHash: string;
let appHeaders: Record<string, string>;

let addresses = 0;
/** An address that nobody used before. */
function newAddress(): string {
  addresses++;
  return `198.51.${addresses >> 8}.${addresses & 255}`;
}

const post = (path: string, body: object, headers: object = {}) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );

const appsUser = {
  async create() {
    const email = `guessed-${randomUUID()}@example.com`;
    const [{ id }] = await adminDb
      .insert(users)
      .values({ tenantId, email, passwordHash, isVerified: true })
      .returning({ id: users.id });
    return { id, email };
  },
  signIn: (email: string, password: string, address: string) =>
    post(
      "/api/auth/login",
      { email, password },
      { ...appHeaders, "x-forwarded-for": address }
    ),
  forgot: (email: string) =>
    post("/api/auth/forgot-password", { email }, appHeaders),
  reset: (email: string, otp: string, newPassword: string) =>
    post(
      "/api/auth/reset-password",
      { email, otp, newPassword },
      { ...appHeaders, "x-forwarded-for": newAddress() }
    ),
};

const dashboard: typeof appsUser = {
  async create() {
    const email = `guessed-${randomUUID()}@sentineltest.com`;
    owners.push(email);
    const { tenant } = await seedTenant({ adminEmail: email });
    await adminDb
      .update(tenants)
      .set({ passwordHash })
      .where(eq(tenants.id, tenant.id));
    return { id: tenant.id, email };
  },
  signIn: (adminEmail, password, address) =>
    post(
      "/dashboard/login",
      { adminEmail, password },
      { "x-forwarded-for": address }
    ),
  forgot: (adminEmail) => post("/tenants/forgot-password", { adminEmail }),
  reset: (adminEmail, otp, newPassword) =>
    post(
      "/tenants/reset-password",
      { adminEmail, otp, newPassword },
      { "x-forwarded-for": newAddress() }
    ),
};

beforeAll(async () => {
  vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
  tenantId = (await seedTenant({ adminEmail: APP })).tenant.id;
  appHeaders = await browserHeaders(APP);
  passwordHash = await hashPassword(PASSWORD);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await cleanupTenants(owners);
});

describe.each([
  ["an app's user", appsUser],
  ["a customer's dashboard login", dashboard],
])(
  "guessing the password of %s, each time from another address",
  (_, login) => {
    /** The answers to `times` wrong passwords, each with how often it came. */
    async function guess(email: string, times: number) {
      const answers: Record<number, number> = {};
      for (let sent = 0; sent < times; sent += 20) {
        const statuses = await Promise.all(
          Array.from({ length: Math.min(20, times - sent) }, async (_, i) => {
            const wrong = `WrongPassword!${sent + i}`;
            return (await login.signIn(email, wrong, newAddress())).status;
          })
        );
        for (const s of statuses) answers[s] = (answers[s] ?? 0) + 1;
      }
      return answers;
    }

    it("ends after 100 wrong ones: the right one doesn't work either", async () => {
      const { email } = await login.create();
      expect(await guess(email, WRONG_PASSWORDS_ALLOWED + 20)).toEqual({
        401: WRONG_PASSWORDS_ALLOWED,
        429: 20,
      });

      const res = await login.signIn(email, PASSWORD, newAddress());
      expect(res.status).toBe(429);
      expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
      const { error } = (await res.json()) as { error: { message: string } };
      expect(error.message).toContain("reset your password");
    });

    it("doesn't keep the owner out where they signed in before", async () => {
      const { email } = await login.create();
      const home = newAddress();
      expect((await login.signIn(email, PASSWORD, home)).status).toBe(200);

      await guess(email, WRONG_PASSWORDS_ALLOWED);
      expect((await login.signIn(email, PASSWORD, home)).status).toBe(200);
    });

    it("remembers the last 20 addresses, no more", async () => {
      const { email } = await login.create();
      const [oldest, ...last20] = Array.from({ length: 21 }, newAddress);
      for (const address of [oldest, ...last20]) {
        await login.signIn(email, PASSWORD, address);
      }

      await guess(email, WRONG_PASSWORDS_ALLOWED);
      expect((await login.signIn(email, PASSWORD, oldest)).status).toBe(429);
      expect((await login.signIn(email, PASSWORD, last20[0])).status).toBe(200);
    });

    it("doesn't count right passwords", async () => {
      const { email } = await login.create();
      await guess(email, WRONG_PASSWORDS_ALLOWED - 1);
      for (let i = 0; i < 3; i++) {
        const res = await login.signIn(email, PASSWORD, newAddress());
        expect(res.status).toBe(200);
      }
    });

    it("starts over with a new password, also for old addresses", async () => {
      const { email } = await login.create();
      const thief = newAddress();
      expect((await login.signIn(email, PASSWORD, thief)).status).toBe(200);
      await guess(email, WRONG_PASSWORDS_ALLOWED);

      await login.forgot(email);
      await backgroundWorkDone();
      const code = vi
        .mocked(sendOtpEmail)
        .mock.calls.filter(([to]) => to === email)
        .at(-1)![1];
      expect((await login.reset(email, code, NEW_PASSWORD)).status).toBe(200);

      const owner = await login.signIn(email, NEW_PASSWORD, newAddress());
      expect(owner.status).toBe(200);
      await guess(email, WRONG_PASSWORDS_ALLOWED);
      expect((await login.signIn(email, PASSWORD, thief)).status).toBe(429);
    });

    it("answers the same for an email without an account", async () => {
      expect(await guess(`nobody-${randomUUID()}@example.com`, 101)).toEqual({
        401: WRONG_PASSWORDS_ALLOWED,
        429: 1,
      });
    });
  }
);

it("forgets where a deleted user signed in from", async () => {
  const { id, email } = await appsUser.create();
  await appsUser.signIn(email, PASSWORD, newAddress());
  await appsUser.signIn(email, "WrongPassword!1", newAddress());
  await gdprDeleteUser(tenantId, id);

  const keys = await redis.keys("*");
  expect(keys.filter((key) => key.includes(email))).toEqual([]);
});
