import { describe, it, expect } from "vitest";
import { db, adminDb } from "../db";
import {
  tenants,
  users,
  sessions,
  otpTokens,
  riskLogs,
  tenantSessions,
  refreshTokenHistory,
} from "../db/schema";
import { sql } from "drizzle-orm";

describe("Database schema smoke tests", () => {
  // Inside your test setup or database initialization file
  console.log(
    "DATABASE_URL check:",
    process.env.DATABASE_URL ? "Defined" : "UNDEFINED"
  );
  it("should connect to the database", async () => {
    const result = await db.execute(sql`SELECT 1 as connected`);
    expect(result.rows[0]).toEqual({ connected: 1 });
  });

  it("should have all 6 tables accessible via Drizzle", async () => {
    const results = await Promise.all([
      adminDb.select().from(tenants).limit(0),
      adminDb.select().from(tenantSessions).limit(0),
      adminDb.select().from(users).limit(0),
      adminDb.select().from(sessions).limit(0),
      adminDb.select().from(otpTokens).limit(0),
      adminDb.select().from(riskLogs).limit(0),
      adminDb.select().from(refreshTokenHistory).limit(0),
    ]);

    results.forEach((result) => {
      expect(Array.isArray(result)).toBe(true);
    });
  });

  it("should enforce unique email constraint on tenants", async () => {
    const duplicateInsert = async () => {
      await adminDb.insert(tenants).values({
        name: "Test Tenant A",
        adminEmail: "duplicate@test.com",
        passwordHash: "hash1",
        publicKey: "pubkey1",
        secretKeyHash: "sechash1",
      });
      await adminDb.insert(tenants).values({
        name: "Test Tenant B",
        adminEmail: "duplicate@test.com",
        passwordHash: "hash2",
        publicKey: "pubkey2",
        secretKeyHash: "sechash2",
      });
    };

    await expect(duplicateInsert()).rejects.toThrow();

    // Cleanup
    await adminDb
      .delete(tenants)
      .where(sql`admin_email = 'duplicate@test.com'`);
  });
});
