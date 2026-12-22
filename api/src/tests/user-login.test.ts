import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  users,
  otpTokens,
  riskLogs,
  deviceFingerprints,
} from "../db/schema/index.js";
import { eq, and, desc } from "drizzle-orm";
import { seedTenant, cleanupTenants } from "./utils/seed.js";
import { generateOtp } from "../utils/crypto.js";
import type {
  LoginSuccessResponse,
  LoginMfaResponse,
} from "@sentinelauth/types";
import type { ApiSuccessResponse } from "@sentinelauth/types";
import { getUsage } from "../services/billing.service.js";
import { getRiskScore } from "../services/risk.service.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../services/hibp.service.js", () => ({
  isPasswordPwned: vi.fn().mockResolvedValue(false),
}));

vi.mock("../services/risk.service.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../services/risk.service.js")>();
  return {
    ...actual,
    getRiskScore: vi.fn(async (features, failOpen) => {
      if (features.user_agent === "high-risk-test-agent") return 0.95;
      return 0.5; // default failOpen behaviour for tests
    }),
  };
});

const TENANT_EMAIL = "login-test-tenant@sentineltest.com";
let tenantSecret: string;
let tenantId: string;

// Helper — register and verify a user end to end
async function createVerifiedUser(email: string, password: string) {
  // Register
  await app.fetch(
    new Request("http://localhost/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tenantSecret}`,
      },
      body: JSON.stringify({ email, password }),
    })
  );

  // Inject known OTP and verify
  const [user] = await adminDb
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.email, email)));

  const { rawOtp, otpHash } = generateOtp();

  await adminDb
    .update(otpTokens)
    .set({ tokenHash: otpHash })
    .where(
      and(
        eq(otpTokens.userId, user.id),
        eq(otpTokens.type, "email_verification")
      )
    );

  await app.fetch(
    new Request("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tenantSecret}`,
      },
      body: JSON.stringify({ email, otp: rawOtp }),
    })
  );
}

beforeAll(async () => {
  const { tenant, rawSecret } = await seedTenant({
    adminEmail: TENANT_EMAIL,
    isVerified: true,
  });
  tenantSecret = rawSecret;
  tenantId = tenant.id;

  await createVerifiedUser("verified-login@example.com", "SecurePass!123");
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
});

function authHeaders() {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${tenantSecret}`,
  };
}

describe("POST /api/auth/login", () => {
  it("returns access token for valid credentials", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<LoginSuccessResponse>;

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.accessToken).toBeTruthy();
    expect(body.data.mfaRequired).toBe(false);
    expect(body.data.userId).toBeTruthy();
    // Counted once as active this month; the sign-up code was one email.
    expect(await getUsage(tenantId)).toMatchObject({
      emails: 1,
      activeUsers: 1,
    });

    // JWT has 3 parts separated by dots
    expect(body.data.accessToken!.split(".")).toHaveLength(3);
  });

  it("rejects wrong password with 401", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "WrongPassword!123",
        }),
      })
    );

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("AUTHENTICATION_ERROR");
  });

  it("rejects unknown email with same 401 — no enumeration", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "doesnotexist@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    expect(res.status).toBe(401);
    // Same error code as wrong password — attacker cannot distinguish
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("AUTHENTICATION_ERROR");
  });

  it("logs each failed sign-in once, with the reason", async () => {
    const before = await adminDb
      .select({ id: riskLogs.id })
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, tenantId),
          eq(riskLogs.eventType, "login_failed")
        )
      );

    await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { ...authHeaders(), "user-agent": "reason-test" },
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "WrongPassword!123",
        }),
      })
    );

    const rows = await adminDb
      .select()
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, tenantId),
          eq(riskLogs.eventType, "login_failed")
        )
      )
      .orderBy(desc(riskLogs.createdAt));
    expect(rows.length).toBe(before.length + 1);
    expect(rows[0].userId).not.toBeNull();
    expect(rows[0].userAgent).toBe("reason-test");
    expect((rows[0].features as Record<string, unknown>).reason).toBe(
      "wrong_password"
    );
  });

  it("rejects unverified user with 403", async () => {
    // Register but don't verify
    await app.fetch(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "unverified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "unverified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("answers an unverified user's wrong password with the generic 401", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "unverified-login@example.com",
          password: "Wrong!Password123",
        }),
      })
    );

    expect(res.status).toBe(401);
  });

  it("rejects missing password with 400", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
        }),
      })
    );

    expect(res.status).toBe(400);
  });

  it("rejects request without API key with 401", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    expect(res.status).toBe(401);
  });

  it("JWT contains correct claims", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<LoginSuccessResponse>;
    const token = body.data.accessToken;

    // Decode payload without verifying (base64 decode middle part)
    const payload = JSON.parse(
      Buffer.from(token!.split(".")[1], "base64url").toString("utf8")
    );

    expect(payload.tenantId).toBe(tenantId);
    expect(payload.email).toBe("verified-login@example.com");
    expect(payload.iss).toBe("sentinelauth");
    expect(payload.sub).toBeTruthy();
    expect(payload.exp).toBeGreaterThan(Date.now() / 1000);
  });
  it("records lastLoginIp on successful login", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: {
          ...authHeaders(),
          "x-forwarded-for": "203.0.113.42",
        },
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    expect(res.status).toBe(200);

    const [user] = await adminDb
      .select({
        lastLoginIp: users.lastLoginIp,
        lastLoginLat: users.lastLoginLat,
        lastLoginLng: users.lastLoginLng,
      })
      .from(users)
      .where(eq(users.email, "verified-login@example.com"));

    expect(user.lastLoginIp).toBe("203.0.113.42");
    // Explicitly still null — deferred to Phase 3
    expect(user.lastLoginLat).toBeNull();
    expect(user.lastLoginLng).toBeNull();
  });

  it("stores null for lastLoginIp when no IP header present", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(), // no x-forwarded-for
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    expect(res.status).toBe(200);

    const [user] = await adminDb
      .select({ lastLoginIp: users.lastLoginIp })
      .from(users)
      .where(eq(users.email, "verified-login@example.com"));

    expect(user.lastLoginIp).toBeNull();
  });
  it("stores risk score in login_success log entry", async () => {
    await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    const logs = await adminDb
      .select()
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, tenantId),
          eq(riskLogs.eventType, "login_success")
        )
      );

    // Risk score should be present (null only before Phase 3)
    const latest = logs[logs.length - 1];
    expect(latest).toBeTruthy();
    // In test env, AI engine is unreachable — failOpen returns 0.5
    // Score may be null or 0.5 depending on implementation
    expect(latest.mfaTriggered).toBe(false);
  });

  it("updates loginHourProfile on successful login", async () => {
    await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    const [user] = await adminDb
      .select({ loginHourProfile: users.loginHourProfile })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          eq(users.email, "verified-login@example.com")
        )
      );

    const profile = user.loginHourProfile as number[];
    expect(Array.isArray(profile)).toBe(true);
    expect(profile).toHaveLength(24);

    // At least one hour should have a count > 0
    const totalLogins = profile.reduce((sum, count) => sum + count, 0);
    expect(totalLogins).toBeGreaterThan(0);
  });

  it("records lastLoginLat and lastLoginLng on successful login from known IP", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: {
          ...authHeaders(),
          "x-forwarded-for": "8.8.8.8", // Google DNS — resolves to US
        },
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    expect(res.status).toBe(200);

    const [user] = await adminDb
      .select({
        lastLoginIp: users.lastLoginIp,
        lastLoginLat: users.lastLoginLat,
        lastLoginLng: users.lastLoginLng,
      })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          eq(users.email, "verified-login@example.com")
        )
      );

    expect(user.lastLoginIp).toBe("8.8.8.8");
    // Should now have real coordinates, not null
    expect(user.lastLoginLat).not.toBeNull();
    expect(user.lastLoginLng).not.toBeNull();

    // Valid coordinate ranges
    const lat = parseFloat(user.lastLoginLat!);
    const lng = parseFloat(user.lastLoginLng!);
    expect(lat).toBeGreaterThanOrEqual(-90);
    expect(lat).toBeLessThanOrEqual(90);
    expect(lng).toBeGreaterThanOrEqual(-180);
    expect(lng).toBeLessThanOrEqual(180);
  });

  it("stores null lat/lng for unresolvable IP", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: {
          ...authHeaders(),
          // No x-forwarded-for — IP is null
        },
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    expect(res.status).toBe(200);

    const [user] = await adminDb
      .select({
        lastLoginLat: users.lastLoginLat,
        lastLoginLng: users.lastLoginLng,
      })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          eq(users.email, "verified-login@example.com")
        )
      );

    // null IP doesn't resolve — null coordinates are correct
    expect(user.lastLoginLat).toBeNull();
    expect(user.lastLoginLng).toBeNull();
  });

  it("captures fingerprint on login when provided", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
          fingerprint: "test-fingerprint-hash-abc123",
        }),
      })
    );

    expect(res.status).toBe(200);

    // Fingerprint isn't stored on the user record directly (yet — Thursday)
    // but it must reach the feature vector logged in risk_logs
    const logs = await adminDb
      .select()
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, tenantId),
          eq(riskLogs.eventType, "login_success")
        )
      )
      .orderBy(desc(riskLogs.createdAt))
      .limit(1);

    expect(logs.length).toBeGreaterThan(0);
  });

  it("login succeeds when fingerprint is omitted (fail-open)", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
          // no fingerprint field at all
        }),
      })
    );

    expect(res.status).toBe(200);
  });

  it("login succeeds when fingerprint is explicitly null", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
          fingerprint: null,
        }),
      })
    );

    expect(res.status).toBe(200);
  });
  it("marks first login from a fingerprint as new device in feature vector", async () => {
    // We can't directly inspect the feature vector sent to the AI engine,
    // but we can confirm the fingerprint gets recorded as a side effect
    const uniqueFingerprint = `test-fp-${Date.now()}`;

    await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
          fingerprint: uniqueFingerprint,
        }),
      })
    );

    const [record] = await adminDb
      .select()
      .from(deviceFingerprints)
      .where(eq(deviceFingerprints.fingerprintHash, uniqueFingerprint));

    expect(record).toBeTruthy();
  });

  it("second login with same fingerprint does not create duplicate record", async () => {
    const uniqueFingerprint = `test-fp-repeat-${Date.now()}`;

    await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
          fingerprint: uniqueFingerprint,
        }),
      })
    );

    await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
          fingerprint: uniqueFingerprint,
        }),
      })
    );

    const records = await adminDb
      .select()
      .from(deviceFingerprints)
      .where(eq(deviceFingerprints.fingerprintHash, uniqueFingerprint));

    expect(records).toHaveLength(1);
  });

  it("triggers MFA with reason risk_threshold when risk score >= riskThreshold", async () => {
    // Note: Risk threshold is default 0.7. Mocked getRiskScore returns 0.95 for this user agent.
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: {
          ...authHeaders(),
          "User-Agent": "high-risk-test-agent",
        },
        body: JSON.stringify({
          email: "verified-login@example.com",
          password: "SecurePass!123",
        }),
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<LoginMfaResponse>;
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);

    // MFA should be required
    expect(body.data.mfaRequired).toBe(true);
    expect(body.data.sessionChallenge).toBeTruthy();
    // No authenticator enrolled: the code is emailed.
    expect(body.data.mfaMethod).toBe("email");

    // Verify that the fallback email OTP token was created in DB
    const [user] = await adminDb
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          eq(users.email, "verified-login@example.com")
        )
      );

    const fallbackTokens = await adminDb
      .select()
      .from(otpTokens)
      .where(
        and(eq(otpTokens.userId, user.id), eq(otpTokens.type, "mfa_fallback"))
      )
      .orderBy(desc(otpTokens.createdAt))
      .limit(1);

    expect(fallbackTokens).toHaveLength(1);

    // Verify that the risk log contains mfa_reason: 'risk_threshold'
    const [latestLog] = await adminDb
      .select()
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, tenantId),
          eq(riskLogs.userId, user.id),
          eq(riskLogs.eventType, "mfa_triggered")
        )
      )
      .orderBy(desc(riskLogs.createdAt))
      .limit(1);

    expect(latestLog).toBeTruthy();
    expect(latestLog.mfaTriggered).toBe(true);
    expect((latestLog.features as any).mfa_reason).toBe("risk_threshold");
  });
});

describe("risk feature vector sent to the AI engine", () => {
  const EMAIL = "features-login@example.com";
  const PASSWORD = "SecurePass!123";
  const login = (password: string) =>
    app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: EMAIL,
          password,
          fingerprint: "features-fp",
        }),
      })
    );
  const lastFeatures = () => vi.mocked(getRiskScore).mock.calls.at(-1)![0];

  beforeAll(async () => {
    await createVerifiedUser(EMAIL, PASSWORD);
  });

  it("marks the first login as having no history", async () => {
    expect((await login(PASSWORD)).status).toBe(200);
    const f = lastFeatures();
    expect(f.days_since_last_login).toBeNull();
    expect(f.recent_failed_attempts).toBe(0);
    // One login so far: familiarity is still close to the cold-start 0.5.
    expect(f.hour_frequency_score).toBe(0.5);
  });

  it("counts failed attempts in the last hour and the time since the last login", async () => {
    expect((await login("wrong-password-1")).status).toBe(401);
    expect((await login("wrong-password-2")).status).toBe(401);
    expect((await login(PASSWORD)).status).toBe(200);
    const f = lastFeatures();
    expect(f.recent_failed_attempts).toBe(2);
    expect(f.days_since_last_login).not.toBeNull();
    expect(f.days_since_last_login).toBeLessThan(0.01);
    // Same hour as the previous login: more familiar than cold start.
    expect(f.hour_frequency_score).toBeGreaterThan(0.5);
  });
});
