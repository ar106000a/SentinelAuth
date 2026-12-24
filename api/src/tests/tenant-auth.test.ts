import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import app from "../index.js";
// import { adminDb } from "../db/index.js";
// import { tenants } from "../db/schema/index.js";
// import { inArray } from "drizzle-orm";
import { seedTenant, cleanupTenants } from "./utils/seed.js";

vi.mock("../services/hibp.service.js", () => ({
  isPasswordPwned: vi.fn().mockResolvedValue(false),
}));

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

const TEST_EMAILS = [
  "auth-middleware-verified@sentineltest.com",
  "auth-middleware-unverified@sentineltest.com",
];

let verifiedSecret: string;
let unverifiedSecret: string;

beforeAll(async () => {
  verifiedSecret = (
    await seedTenant({ adminEmail: TEST_EMAILS[0], isVerified: true })
  ).rawSecret;
  unverifiedSecret = (
    await seedTenant({ adminEmail: TEST_EMAILS[1], isVerified: false })
  ).rawSecret;
});

afterAll(async () => {
  await cleanupTenants(TEST_EMAILS);
});

/** A call to the API, which every request must bring a key for. */
const callWith = (authorization?: string) =>
  app.request("/api/auth/cookie-clear", {
    method: "POST",
    headers: authorization ? { Authorization: authorization } : {},
  });

describe("tenantContext middleware", () => {
  it("lets a verified tenant's key in", async () => {
    expect((await callWith(`Bearer ${verifiedSecret}`)).status).toBe(200);
  });

  it.each([
    ["no Authorization header", undefined],
    ["a header that is no Bearer key", "NotBearer abc123"],
    ["a key that doesn't exist", "Bearer invalidkeyvalue"],
  ])("refuses %s", async (_what, authorization) => {
    expect((await callWith(authorization)).status).toBe(401);
  });

  it("refuses a tenant that hasn't confirmed its email", async () => {
    expect((await callWith(`Bearer ${unverifiedSecret}`)).status).toBe(403);
  });

  it("does not require auth on /health", async () => {
    const res = await app.fetch(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
  });

  it("does not require auth on /tenants/register", async () => {
    try {
      const res = await app.fetch(
        new Request("http://localhost/tenants/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Public Route Test",
            adminEmail: "public-route-test@sentineltest.com",
            password: "SuperSecure!Password123",
          }),
        })
      );

      // 201 or 409 both mean the route was reached without auth
      expect([201, 409]).toContain(res.status);
    } finally {
      await cleanupTenants(["public-route-test@sentineltest.com"]);
    }
  });
});
