import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Pool, PoolClient } from "pg";
import { afterEach, beforeEach, expect, it } from "vitest";
import { adminPool, pool } from "../db";
import { withTenant } from "../db/with-tenant";

// A restart of Postgres cuts every open connection. An error that nobody
// listens for ends the process: Vitest reports it as an unhandled error.
let admin: PoolClient;
beforeEach(async () => {
  admin = await adminPool.connect();
});
afterEach(() => admin.release());

async function cut(processId: number): Promise<void> {
  await admin.query("SELECT pg_terminate_backend($1)", [processId]);
  await sleep(100);
}

const processIdOf = async (connection: PoolClient): Promise<number> =>
  (await connection.query("SELECT pg_backend_pid() AS id")).rows[0].id;

const answers = async (from: Pool) =>
  (await from.query("SELECT 1 AS ok")).rows[0].ok === 1;

it.each([
  ["app", pool],
  ["admin", adminPool],
])("goes on after losing an unused %s connection", async (_name, from) => {
  const connection = await from.connect();
  const processId = await processIdOf(connection);
  connection.release();

  await cut(processId);

  expect(await answers(from)).toBe(true);
});

it("goes on after losing a connection that a request holds", async () => {
  const request = withTenant(randomUUID(), async (connection) => {
    await cut(await processIdOf(connection));
    await connection.query("SELECT 1");
  });

  await expect(request).rejects.toThrow();
  expect(await answers(pool)).toBe(true);
});
