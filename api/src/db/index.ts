import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { env } from "../config/env";

// "timestamp" columns hold UTC: NOW() and DEFAULT NOW() must agree with that,
// whatever time zone the database server is set to.
const options = "-c TimeZone=UTC";

// Superuser pool — for migrations and admin ops only, bypasses RLS
export const adminPool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  options,
});

// App user pool — RLS enforced, used for all API operations
export const pool = new Pool({
  connectionString: env.DATABASE_APP_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  options,
});

// Open connections break when Postgres restarts; the pools then make new ones.
// But an error that nobody listens for would end the whole process.
for (const connections of [adminPool, pool]) {
  connections.on("error", (err) => {
    console.error("Database connection lost:", err.message);
  });
  // The pool doesn't listen while a request holds the connection. That request
  // fails with its next query, which is logged like any other error.
  connections.on("connect", (client) => client.on("error", () => {}));
}

// Admin db — only for migrations/schema operations
export const adminDb = drizzle(adminPool, { schema });

// App db — always use this in API code
export const db = drizzle(pool, { schema });
