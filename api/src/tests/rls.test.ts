import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { db, adminDb, adminPool, pool } from "../db";
import {
  tenants,
  users,
  sessions,
  otpTokens,
  riskLogs,
  deviceFingerprints,
  riskChecks,
} from "../db/schema";
import { withTenant } from "../db/with-tenant";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import * as schema from "../db/schema";
import { env } from "../config/env";
import { PoolClient } from "pg";

// Test tenant data
const tenantA = {
  name: "Tenant A",
  adminEmail: "admin-a@rls-test.com",
  passwordHash: "hash_a",
  publicKey: "pubkey_a",
  secretKeyHash: "sechash_a",
};

const tenantB = {
  name: "Tenant B",
  adminEmail: "admin-b@rls-test.com",
  passwordHash: "hash_b",
  publicKey: "pubkey_b",
  secretKeyHash: "sechash_b",
};

let tenantAId: string;
let tenantBId: string;

beforeAll(async () => {
  const [a] = await adminDb.insert(tenants).values(tenantA).returning();
  const [b] = await adminDb.insert(tenants).values(tenantB).returning();
  tenantAId = a.id;
  tenantBId = b.id;

  await adminDb.insert(users).values({
    tenantId: tenantAId,
    email: "user@tenant-a.com",
    passwordHash: "userhash_a",
  });

  await adminDb.insert(users).values({
    tenantId: tenantBId,
    email: "user@tenant-b.com",
    passwordHash: "userhash_b",
  });
});

afterAll(async () => {
  // Cleanup — cascade deletes users too
  await adminDb
    .delete(tenants)
    .where(
      sql`admin_email IN ('admin-a@rls-test.com', 'admin-b@rls-test.com')`
    );
  //   await pool.end(); //setup.ts is ending the pool globally for all test files
});

const riskCheck = (tenantId: string) => ({
  tenantId,
  userId: "same-id-in-both-apps",
  deviceHash: "hash",
  ipAddress: "39.32.0.1",
  status: "no_history",
  signals: [],
  missing: [],
  history: "none",
});

describe("RLS tenant isolation", () => {
  it("tenant A can only see their own users", async () => {
    const result = await withTenant(tenantAId, async (client: PoolClient) => {
      const tenantDb = drizzle(client, { schema });
      return tenantDb.select().from(users);
    });

    expect(result).toHaveLength(1);
    expect(result[0].email).toBe("user@tenant-a.com");
    expect(result[0].tenantId).toBe(tenantAId);
  });

  it("tenant B can only see their own users", async () => {
    const result = await withTenant(tenantBId, async (client: PoolClient) => {
      const tenantDb = drizzle(client, { schema });
      return tenantDb.select().from(users);
    });

    expect(result).toHaveLength(1);
    expect(result[0].email).toBe("user@tenant-b.com");
    expect(result[0].tenantId).toBe(tenantBId);
  });

  it("tenant A cannot see tenant B users even with explicit query", async () => {
    const result = await withTenant(tenantAId, async (client: PoolClient) => {
      const tenantDb = drizzle(client, { schema });
      // Explicitly try to query tenant B's user by email
      return tenantDb
        .select()
        .from(users)
        .where(eq(users.email, "user@tenant-b.com"));
    });

    // RLS filters this out — returns empty, not tenant B's data
    expect(result).toHaveLength(0);
  });

  it("queries without tenant context return zero rows under app_user", async () => {
    await adminDb.insert(riskChecks).values(riskCheck(tenantAId));
    const tables = [
      users,
      sessions,
      otpTokens,
      riskLogs,
      deviceFingerprints,
      riskChecks,
    ];

    for (const table of tables) {
      await expect(db.select().from(table)).resolves.toHaveLength(0);
    }
  });
});

describe("risk checks of two apps", () => {
  it("are out of each other's reach, also for the same user ID", async () => {
    await adminDb.insert(riskChecks).values(riskCheck(tenantBId));
    const seen = await withTenant(tenantAId, (client) =>
      drizzle(client, { schema }).select().from(riskChecks)
    );
    expect(new Set(seen.map((row) => row.tenantId))).toEqual(
      new Set([tenantAId])
    );
    const deleted = await withTenant(tenantAId, (client) =>
      drizzle(client, { schema })
        .delete(riskChecks)
        .where(eq(riskChecks.tenantId, tenantBId))
        .returning()
    );
    expect(deleted).toEqual([]);
  });

  it("can't be written for another app", async () => {
    await expect(
      withTenant(tenantAId, (client) =>
        drizzle(client, { schema })
          .insert(riskChecks)
          .values(riskCheck(tenantBId))
      )
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining("row-level security") },
    });
  });
});

describe("rights of the app's database user", () => {
  const appUser = new URL(env.DATABASE_APP_URL).username;

  it("reaches only tables whose row rules can't be switched off", async () => {
    const { rows } = await adminPool.query(
      `SELECT relname FROM pg_class
       WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace
         AND NOT (relrowsecurity AND relforcerowsecurity)
         AND has_table_privilege($1, oid, 'SELECT, INSERT, UPDATE, DELETE')`,
      [appUser]
    );
    expect(rows).toEqual([]);
  });

  it("can't read the tenants with their keys", async () => {
    await expect(db.select().from(tenants)).rejects.toMatchObject({
      cause: { message: "permission denied for table tenants" },
    });
  });

  it("gets no rights on a new table by itself", async () => {
    const client = await adminPool.connect();
    try {
      await client.query("BEGIN; CREATE TABLE new_table (id int)");
      const { rows } = await client.query(
        "SELECT has_table_privilege($1, 'new_table', 'SELECT') AS readable",
        [appUser]
      );
      expect(rows).toEqual([{ readable: false }]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describe("time zone", () => {
  it.each([
    ["admin", adminPool],
    ["app", pool],
  ])("is UTC on the %s connection", async (_name, connections) => {
    const { rows } = await connections.query("SHOW timezone");
    expect(rows).toEqual([{ TimeZone: "UTC" }]);
  });
});
