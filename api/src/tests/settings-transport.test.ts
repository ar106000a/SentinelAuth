import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { adminDb } from "../db/index.js";
import { tenants } from "../db/schema/index.js";
import { updateTenantSettings } from "../services/tenant-settings.service.js";
import { ConflictError } from "../utils/error.js";
import { cleanupTenants } from "./utils/seed.js";

const TEST_EMAIL = "settings-transport-db@sentineltest.com";
let tenantId: string;

beforeAll(async () => {
  await cleanupTenants([TEST_EMAIL]);

  const [created] = await adminDb
    .insert(tenants)
    .values({
      name: "Settings Transport DB Test",
      adminEmail: TEST_EMAIL,
      passwordHash: "hash",
      publicKey: "pub_test_settings_transport",
      secretKeyHash: "sec_hash_settings_transport_db_test",
      isVerified: true,
      settings: {
        riskThreshold: 0.7,
        failOpen: true,
        allowedOrigins: ["https://app.acme.com"],
        tokenTransport: "body",
      },
      customDomain: null,
      domainStatus: "none",
      transportVersion: 1,
    })
    .returning({ id: tenants.id });

  tenantId = created.id;
});

afterAll(async () => {
  await cleanupTenants([TEST_EMAIL]);
});

describe("updateTenantSettings DB-backed transport behavior", () => {
  it("rejects switching to cookie with 409 DOMAIN_NOT_ACTIVE when domain is not active", async () => {
    await expect(
      updateTenantSettings(tenantId, { tokenTransport: "cookie" })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "DOMAIN_NOT_ACTIVE",
    });

    const [row] = await adminDb
      .select({
        settings: tenants.settings,
        transportVersion: tenants.transportVersion,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    expect(row.settings.tokenTransport).toBe("body");
    expect(row.transportVersion).toBe(1);
  });

  it("increments transport_version when switching between body and cookie on an active domain", async () => {
    await adminDb
      .update(tenants)
      .set({ customDomain: "auth.acme-db-test.com", domainStatus: "active" })
      .where(eq(tenants.id, tenantId));

    const updated = await updateTenantSettings(tenantId, {
      tokenTransport: "cookie",
    });
    expect(updated.tokenTransport).toBe("cookie");

    let [row] = await adminDb
      .select({ transportVersion: tenants.transportVersion })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    expect(row.transportVersion).toBe(2);

    await updateTenantSettings(tenantId, { tokenTransport: "body" });
    [row] = await adminDb
      .select({ transportVersion: tenants.transportVersion })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    expect(row.transportVersion).toBe(3);
  });

  it("preserves allowedOrigins and tokenTransport on unrelated updates and allows updates on degraded cookie tenant", async () => {
    await updateTenantSettings(tenantId, { tokenTransport: "cookie" });

    // Simulate domain degrading after tenant was already on cookie
    await adminDb
      .update(tenants)
      .set({ domainStatus: "degraded" })
      .where(eq(tenants.id, tenantId));

    const updated = await updateTenantSettings(tenantId, {
      riskThreshold: 0.45,
    });
    expect(updated.riskThreshold).toBe(0.45);
    expect(updated.allowedOrigins).toEqual(["https://app.acme.com"]);
    expect(updated.tokenTransport).toBe("cookie");

    const [row] = await adminDb
      .select({ transportVersion: tenants.transportVersion })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    // Version bumped only from body->cookie (3 -> 4), not from riskThreshold update
    expect(row.transportVersion).toBe(4);
  });

  it("serializes concurrent updates via FOR UPDATE without overwriting sibling settings", async () => {
    await adminDb
      .update(tenants)
      .set({
        domainStatus: "active",
        settings: {
          riskThreshold: 0.7,
          failOpen: true,
          allowedOrigins: ["https://initial.acme.com"],
          tokenTransport: "body",
        },
      })
      .where(eq(tenants.id, tenantId));

    await Promise.all([
      updateTenantSettings(tenantId, {
        allowedOrigins: ["https://concurrent.acme.com"],
      }),
      updateTenantSettings(tenantId, { tokenTransport: "cookie" }),
    ]);

    const [row] = await adminDb
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    expect(row.settings.allowedOrigins).toEqual([
      "https://concurrent.acme.com",
    ]);
    expect(row.settings.tokenTransport).toBe("cookie");
    // Ensure ConflictError type is exercised cleanly
    expect(new ConflictError("x", "DOMAIN_NOT_ACTIVE").statusCode).toBe(409);
  });
});
