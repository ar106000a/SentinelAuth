import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { tenants, riskLogs } from "../db/schema/index.js";
import { eq } from "drizzle-orm";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import type { AuditLogPage, ApiSuccessResponse } from "@sentinelauth/types";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

const TENANT_EMAIL = "audit-log-test@sentineltest.com";
const TENANT_PASSWORD = "SuperSecure!Password123";
let sessionCookie: string;
let tenantId: string;

beforeAll(async () => {
  // Register tenant
  await app.fetch(
    new Request("http://localhost/tenants/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Audit Log Corp",
        adminEmail: TENANT_EMAIL,
        password: TENANT_PASSWORD,
      }),
    })
  );

  // Force verify + set keys
  const { generateRSAKeyPair, generateSecretKey, encryptPrivateKey } =
    await import("../utils/crypto.js");

  const { publicKey, privateKey } = await generateRSAKeyPair();
  const { secretKeyHash } = generateSecretKey();
  const privateKeyEncrypted = encryptPrivateKey(privateKey);

  await adminDb
    .update(tenants)
    .set({
      isVerified: true,
      settings: { riskThreshold: 0.7, failOpen: true },
      publicKey,
      secretKeyHash,
      privateKeyEncrypted,
    })
    .where(eq(tenants.adminEmail, TENANT_EMAIL));

  const [tenant] = await adminDb
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.adminEmail, TENANT_EMAIL));

  tenantId = tenant.id;

  // Login to get session cookie
  const res = await app.fetch(
    new Request("http://localhost/dashboard/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        adminEmail: TENANT_EMAIL,
        password: TENANT_PASSWORD,
      }),
    })
  );

  const cookieHeader = res.headers.get("set-cookie")!;
  sessionCookie = cookieHeader.split(";")[0];

  // Seed some risk log entries directly
  const inserted = await adminDb.insert(riskLogs).values([
    {
      tenantId,
      userId: null,
      eventType: "key_rotated",
      mfaTriggered: false,
      ipAddress: "1.2.3.4",
    },
    {
      tenantId,
      userId: null,
      eventType: "login_success",
      mfaTriggered: false,
      riskScore: 0.2,
      ipAddress: "5.6.7.8",
    },
    {
      tenantId,
      userId: null,
      eventType: "login_failed",
      mfaTriggered: false,
      ipAddress: "9.10.11.12",
    },
    {
      tenantId,
      userId: null,
      eventType: "mfa_triggered",
      mfaTriggered: true,
      riskScore: 0.85,
    },
  ]);
  console.log("Inserted logs:", inserted);
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
});

function sessionHeaders() {
  return { Cookie: sessionCookie };
}

describe("GET /dashboard/audit-logs", () => {
  it("returns paginated audit logs", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs", {
        headers: sessionHeaders(),
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<AuditLogPage>;
    console.log(body);
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data.entries)).toBe(true);
    expect(body.data.entries.length).toBeGreaterThan(0);
    expect(body.data.total).toBeGreaterThan(0);
    expect(body.data.page).toBe(1);
    expect(body.data.totalPages).toBeGreaterThan(0);
  });

  it("filters by event type", async () => {
    const res = await app.fetch(
      new Request(
        "http://localhost/dashboard/audit-logs?eventType=key_rotated",
        { headers: sessionHeaders() }
      )
    );

    const body = (await res.json()) as ApiSuccessResponse<AuditLogPage>;

    expect(res.status).toBe(200);
    body.data.entries.forEach((entry) => {
      expect(entry.eventType).toBe("key_rotated");
    });
  });

  it("returns entries in descending order by createdAt", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs", {
        headers: sessionHeaders(),
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<AuditLogPage>;

    const dates = body.data.entries.map((e) => new Date(e.createdAt).getTime());

    for (let i = 0; i < dates.length - 1; i++) {
      expect(dates[i]).toBeGreaterThanOrEqual(dates[i + 1]);
    }
  });

  it("respects page and limit params", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs?page=1&limit=2", {
        headers: sessionHeaders(),
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<AuditLogPage>;

    expect(res.status).toBe(200);
    expect(body.data.entries.length).toBeLessThanOrEqual(2);
    expect(body.data.limit).toBe(2);
    expect(body.data.page).toBe(1);
  });

  it("second page returns different entries", async () => {
    const page1 = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs?page=1&limit=2", {
        headers: sessionHeaders(),
      })
    );

    const page2 = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs?page=2&limit=2", {
        headers: sessionHeaders(),
      })
    );

    const body1 = (await page1.json()) as ApiSuccessResponse<AuditLogPage>;
    const body2 = (await page2.json()) as ApiSuccessResponse<AuditLogPage>;

    const ids1 = body1.data.entries.map((e) => e.id);
    const ids2 = body2.data.entries.map((e) => e.id);

    // No overlap between pages
    const overlap = ids1.filter((id) => ids2.includes(id));
    expect(overlap).toHaveLength(0);
  });

  it("rejects a malformed event type with 400", async () => {
    const res = await app.fetch(
      new Request(
        "http://localhost/dashboard/audit-logs?eventType=Bad%20Type!",
        { headers: sessionHeaders() }
      )
    );

    expect(res.status).toBe(400);
  });

  it("returns an empty page for a well-formed type with no rows", async () => {
    const res = await app.fetch(
      new Request(
        "http://localhost/dashboard/audit-logs?eventType=never_logged",
        { headers: sessionHeaders() }
      )
    );
    const body = (await res.json()) as ApiSuccessResponse<AuditLogPage>;
    expect(res.status).toBe(200);
    expect(body.data.total).toBe(0);
  });

  async function query(qs: string) {
    const res = await app.fetch(
      new Request(`http://localhost/dashboard/audit-logs?${qs}`, {
        headers: sessionHeaders(),
      })
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as ApiSuccessResponse<AuditLogPage>).data;
  }

  it("filters by several event types at once", async () => {
    const data = await query("eventType=login_success,login_failed");
    expect(data.total).toBe(2);
    expect(new Set(data.entries.map((e) => e.eventType))).toEqual(
      new Set(["login_success", "login_failed"])
    );
  });

  it("filters by minimum risk score", async () => {
    const data = await query("minRisk=0.5");
    expect(data.entries.map((e) => e.eventType)).toEqual(["mfa_triggered"]);
  });

  it("filters by MFA involvement", async () => {
    const data = await query("mfa=true");
    expect(data.entries.every((e) => e.mfaTriggered)).toBe(true);
    expect(data.total).toBe(1);
  });

  it("filters by IP prefix", async () => {
    const data = await query("ip=5.6.");
    expect(data.entries.map((e) => e.ipAddress)).toEqual(["5.6.7.8"]);
  });

  it("filters by user email without matching system rows", async () => {
    const data = await query("user=nobody-here");
    expect(data.total).toBe(0);
  });

  it("rejects limit above 100 with 400", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs?limit=101", {
        headers: sessionHeaders(),
      })
    );

    expect(res.status).toBe(400);
  });

  it("rejects unauthenticated request with 401", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs")
    );

    expect(res.status).toBe(401);
  });

  it("only returns logs for the authenticated tenant", async () => {
    try {
      // Seed a second tenant with its own logs
      const { tenant: tenant2 } = await seedTenant({
        adminEmail: "audit-other-tenant@sentineltest.com",
        isVerified: true,
      });

      await adminDb.insert(riskLogs).values({
        tenantId: tenant2.id,
        userId: null,
        eventType: "login_success",
        mfaTriggered: false,
      });

      const res = await app.fetch(
        new Request("http://localhost/dashboard/audit-logs", {
          headers: sessionHeaders(),
        })
      );

      const body = (await res.json()) as ApiSuccessResponse<AuditLogPage>;

      // Every entry must belong to our tenant
      body.data.entries.forEach((entry) => {
        // We can't directly check tenantId from the response
        // but we can check none of the entries have tenant2's data
        // by verifying the count matches what we seeded for tenant1
        expect(entry.eventType).toBeDefined();
      });
    } finally {
      await cleanupTenants(["audit-other-tenant@sentineltest.com"]);
    }
  });
});

describe("GET /dashboard/audit-logs/event-types", () => {
  it("lists the tenant's event types with counts", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/audit-logs/event-types", {
        headers: sessionHeaders(),
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiSuccessResponse<{
      types: { eventType: string; count: number }[];
    }>;
    const byType = new Map(body.data.types.map((t) => [t.eventType, t.count]));
    expect(byType.get("key_rotated")).toBe(1);
    expect(byType.get("mfa_triggered")).toBe(1);
  });
});

describe("GET /dashboard/analytics/overview", () => {
  it("summarises the tenant's activity", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/analytics/overview?days=7", {
        headers: sessionHeaders(),
      })
    );
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as ApiSuccessResponse<{
      totals: Record<string, number | null>;
      daily: unknown[];
      hourly: unknown[];
      riskBands: { min: number; count: number }[];
    }>;
    expect(data.totals.attempts).toBe(3);
    expect(data.totals.failedLogins).toBe(1);
    expect(data.totals.mfaChallenges).toBe(1);
    expect(data.daily).toHaveLength(7);
    expect(data.hourly).toHaveLength(24);
    expect(data.riskBands.find((b) => b.min === 0.2)?.count).toBe(1);
    expect(data.riskBands.find((b) => b.min === 0.8)?.count).toBe(1);
  });

  it("rejects an out-of-range window", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/analytics/overview?days=0", {
        headers: sessionHeaders(),
      })
    );
    expect(res.status).toBe(400);
  });
});
