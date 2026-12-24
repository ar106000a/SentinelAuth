// What is stored of an emailed code, and what happens when somebody signs up
// twice at the same moment.
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "crypto";
import { eq, like } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { otpTokens, tenants, users } from "../db/schema/index.js";
import { sendOtpEmail } from "../services/email.service.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

const OWNER = "codes-app@sentineltest.com";
const CUSTOMERS = "codes-customer-";
const PASSWORD = "SecurePassword!123";

const post = (path: string, body: object, key?: string) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key === undefined ? {} : { Authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify(body),
    })
  );

const codesEmailedTo = (email: string): string[] =>
  vi
    .mocked(sendOtpEmail)
    .mock.calls.filter(([to]) => to === email)
    .map(([, code]) => code);

afterEach(() => vi.unstubAllEnvs());

afterAll(async () => {
  await cleanupTenants([OWNER]);
  await adminDb
    .delete(tenants)
    .where(like(tenants.adminEmail, `${CUSTOMERS}%`));
});

describe("a stored code", () => {
  it("can't be found by hashing all six-digit numbers", async () => {
    const adminEmail = `${CUSTOMERS}${randomUUID()}@sentineltest.com`;
    await post("/tenants/register", {
      name: "Stored Code Ltd",
      adminEmail,
      password: PASSWORD,
    });
    const [code] = codesEmailedTo(adminEmail);
    const [stored] = await adminDb
      .select({ tokenHash: otpTokens.tokenHash })
      .from(otpTokens)
      .innerJoin(tenants, eq(tenants.id, otpTokens.tenantId))
      .where(eq(tenants.adminEmail, adminEmail));

    const plainHash = createHash("sha256").update(code).digest("hex");
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.tokenHash).not.toBe(plainHash);
  });
});

describe("signing up twice at the same moment", () => {
  it("makes one account and sends one code (an app's user)", async () => {
    vi.stubEnv("RATE_LIMIT_DISABLED", "false");
    const { rawSecret } = await seedTenant({ adminEmail: OWNER });
    const email = `codes-${randomUUID()}@example.com`;
    const answers = await Promise.all(
      [1, 2, 3, 4].map(() =>
        post("/api/auth/register", { email, password: PASSWORD }, rawSecret)
      )
    );

    expect(answers.map((res) => res.status)).toEqual([201, 201, 201, 201]);
    const accounts = await adminDb
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    expect(accounts).toHaveLength(1);
    const codes = codesEmailedTo(email);
    expect(codes).toHaveLength(1);
    const verified = await post(
      "/api/auth/verify-email",
      { email, otp: codes[0], password: PASSWORD },
      rawSecret
    );
    expect(verified.status).toBe(200);
  });

  it("makes one account and sends one code (a customer)", async () => {
    vi.stubEnv("RATE_LIMIT_DISABLED", "false");
    const adminEmail = `${CUSTOMERS}${randomUUID()}@sentineltest.com`;
    const answers = await Promise.all(
      [1, 2, 3, 4].map(() =>
        post("/tenants/register", {
          name: "Double Click Ltd",
          adminEmail,
          password: PASSWORD,
        })
      )
    );

    expect(answers.map((res) => res.status)).toEqual([201, 201, 201, 201]);
    const codes = codesEmailedTo(adminEmail);
    expect(codes).toHaveLength(1);
    const verified = await post("/tenants/verify-email", {
      adminEmail,
      otp: codes[0],
      password: PASSWORD,
    });
    expect(verified.status).toBe(200);
  });
});
