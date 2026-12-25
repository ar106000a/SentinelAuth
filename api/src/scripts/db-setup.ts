/* eslint-disable no-console -- command-line script: output is the interface */
/**
 * One command to prepare a database for the API, safe to run repeatedly:
 *
 *   1. Apply Drizzle migrations (as the owner role in DATABASE_URL).
 *   2. Create or update the non-superuser role from DATABASE_APP_URL and give
 *      it access to the tables with row-level security, and to no others.
 *   3. Enable and force row-level security with the tenant policies.
 *
 * Usage: pnpm --filter @sentinelauth/api db:setup
 * (Docker: runs before the API starts.)
 */
import fs from "fs";
import path from "path";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { env } from "../config/env";
import { TENANT_TABLES } from "../db/tenant-tables";

const MIGRATIONS_DIR = path.resolve(__dirname, "../db/migrations");
const RLS_TABLES = [
  "users",
  "sessions",
  "otp_tokens",
  "risk_logs",
  "device_fingerprints",
];

async function main() {
  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    console.log("• Applying migrations…");
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_DIR });

    const appUrl = new URL(env.DATABASE_APP_URL);
    const role = decodeURIComponent(appUrl.username);
    const password = decodeURIComponent(appUrl.password);
    const dbName = decodeURIComponent(appUrl.pathname.replace(/^\//, ""));
    if (!role || !password)
      throw new Error("DATABASE_APP_URL must include a user and password");
    const roleId = client.escapeIdentifier(role);

    console.log(`• Ensuring application role ${role}…`);
    const { rowCount } = await client.query(
      "SELECT 1 FROM pg_roles WHERE rolname = $1",
      [role]
    );
    await client.query(
      `${rowCount ? "ALTER" : "CREATE"} ROLE ${roleId} WITH LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD ${client.escapeLiteral(password)}`
    );
    await client.query(
      `GRANT CONNECT ON DATABASE ${client.escapeIdentifier(dbName)} TO ${roleId}`
    );
    await client.query(`GRANT USAGE ON SCHEMA public TO ${roleId}`);
    // Earlier versions granted every table, `tenants` with its keys included.
    // One transaction, so that a running API never finds itself without rights.
    await client.query("BEGIN");
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${roleId}`
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${roleId}`
    );
    await client.query(
      `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${roleId}`
    );
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ${TENANT_TABLES.join(", ")} TO ${roleId}`
    );
    await client.query("COMMIT");

    console.log("• Ensuring row-level security…");
    const { rows } = await client.query(
      "SELECT tablename FROM pg_policies WHERE policyname = 'tenant_isolation' AND tablename = ANY($1)",
      [RLS_TABLES]
    );
    if (rows.length === 0) {
      await client.query(
        fs.readFileSync(path.join(MIGRATIONS_DIR, "rls-policies.sql"), "utf8")
      );
    } else if (rows.length !== RLS_TABLES.length) {
      throw new Error(
        `Partial RLS setup found (${rows.map((r) => r.tablename).join(", ")}). Fix by hand: see rls-policies.sql`
      );
    }
    for (const table of RLS_TABLES) {
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }

    console.log("✓ Database ready.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(
    "✗ Database setup failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
