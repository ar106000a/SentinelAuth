/**
 * Sends the webhooks that are due, again and again until they get through.
 *
 * A server claims a row before it sends it, by moving its next attempt a
 * minute ahead. If that server stops halfway, the row is due again: an event is
 * sent at least once, and can come twice. Nobody waits for a slow receiver but
 * that receiver's own events, as each has a few places only.
 */
import { and, eq, sql } from "drizzle-orm";
import { adminDb } from "../db";
import {
  tenants,
  webhookDeliveries,
  webhookEndpoints,
  type WebhookDelivery,
} from "../db/schema";
import { inBackground } from "../lib/background";
import { postWebhook, type WebhookResult } from "../lib/webhook-request";
import { decryptPrivateKey } from "../utils/crypto";
import { sendWebhookOffEmail } from "./email.service";
import { TEST_EVENT } from "./webhook-events.service";

/** Between one attempt and the next: 28 hours in all. */
export const RETRY_DELAYS_SECONDS = [
  10,
  60,
  10 * 60,
  60 * 60,
  3 * 60 * 60,
  8 * 60 * 60,
  16 * 60 * 60,
];
/** Longer than a request may take. */
const CLAIM = sql`NOW() + INTERVAL '1 minute'`;
const AT_ONCE = 50;
const AT_ONCE_PER_ENDPOINT = 5;
const INTERVAL_MS = 2000;

interface Claimed {
  id: string;
  endpointId: string;
  eventType: string;
  body: string;
  attempts: number;
  url: string;
  secretEncrypted: string;
}

/** How many requests this server has open, per endpoint. */
const open = new Map<string, number>();

async function claimDue(): Promise<Claimed[]> {
  const busy = JSON.stringify(Object.fromEntries(open));
  const total = [...open.values()].reduce((sum, n) => sum + n, 0);
  const { rows } = await adminDb.execute<Claimed & Record<string, unknown>>(sql`
    WITH due AS (
      SELECT d.id, d.endpoint_id,
             row_number() OVER (PARTITION BY d.endpoint_id ORDER BY d.next_attempt_at) AS place
      FROM webhook_deliveries d
      JOIN webhook_endpoints e ON e.id = d.endpoint_id AND e.enabled
      WHERE d.status = 'pending' AND d.next_attempt_at <= NOW()
    ), claimed AS MATERIALIZED (
      SELECT d.id
      FROM webhook_deliveries d
      WHERE d.id IN (
          SELECT id FROM due
          WHERE place <= ${AT_ONCE_PER_ENDPOINT}::int - COALESCE((${busy}::jsonb ->> endpoint_id::text)::int, 0)
        )
        -- Once more, for when another server has just had the row.
        AND d.status = 'pending' AND d.next_attempt_at <= NOW()
      ORDER BY d.next_attempt_at
      LIMIT ${Math.max(0, AT_ONCE - total)}::int
      FOR UPDATE SKIP LOCKED
    )
    UPDATE webhook_deliveries d
    SET attempts = d.attempts + 1, next_attempt_at = ${CLAIM}
    FROM claimed, webhook_endpoints e
    WHERE d.id = claimed.id AND e.id = d.endpoint_id
    RETURNING d.id, d.endpoint_id AS "endpointId", d.event_type AS "eventType",
              d.body, d.attempts, e.url, e.secret_encrypted AS "secretEncrypted"
  `);
  return rows;
}

async function recordResult(
  { id, endpointId, eventType, attempts }: Claimed,
  { ok, status, error }: WebhookResult
): Promise<void> {
  const delay = RETRY_DELAYS_SECONDS[attempts - 1];
  const again = !ok && delay !== undefined && eventType !== TEST_EVENT;
  const [row] = await adminDb
    .update(webhookDeliveries)
    .set({
      status: ok ? "delivered" : again ? "pending" : "failed",
      responseStatus: status,
      error,
      ...(ok && { deliveredAt: sql`NOW()` }),
      // Spread out, so that what failed together doesn't come back together.
      ...(again && {
        nextAttemptAt: sql`NOW() + make_interval(secs => ${delay * (0.9 + Math.random() * 0.2)})`,
      }),
    })
    .where(
      and(
        eq(webhookDeliveries.id, id),
        // Not if it has been claimed again in the meantime.
        eq(webhookDeliveries.attempts, attempts)
      )
    )
    .returning({ id: webhookDeliveries.id });
  if (row && !ok && !again && eventType !== TEST_EVENT) {
    await turnOffIfDead(endpointId, id);
  }
}

/** When an event has failed for good, and nothing got through since it happened. */
async function turnOffIfDead(
  endpointId: string,
  failedId: string
): Promise<void> {
  const [off] = await adminDb
    .update(webhookEndpoints)
    .set({ enabled: false, turnedOffAt: sql`NOW()` })
    .where(
      and(
        eq(webhookEndpoints.id, endpointId),
        eq(webhookEndpoints.enabled, true),
        sql`NOT EXISTS (
          SELECT 1 FROM webhook_deliveries d, webhook_deliveries failed
          WHERE d.endpoint_id = ${endpointId} AND failed.id = ${failedId}
            AND d.delivered_at > failed.created_at
        )`
      )
    )
    .returning({
      tenantId: webhookEndpoints.tenantId,
      url: webhookEndpoints.url,
    });
  if (!off) return;
  const [tenant] = await adminDb
    .select({ name: tenants.name, adminEmail: tenants.adminEmail })
    .from(tenants)
    .where(eq(tenants.id, off.tenantId));
  if (tenant)
    await sendWebhookOffEmail(tenant.adminEmail, tenant.name, off.url);
}

async function send(claimed: Claimed): Promise<void> {
  const { id, endpointId, url, body, secretEncrypted } = claimed;
  open.set(endpointId, (open.get(endpointId) ?? 0) + 1);
  try {
    const secret = decryptPrivateKey(secretEncrypted);
    await recordResult(claimed, await postWebhook(url, secret, { id, body }));
  } finally {
    const left = open.get(endpointId)! - 1;
    if (left > 0) open.set(endpointId, left);
    else open.delete(endpointId);
  }
}

/** Returns how many it started. `wait`: until they are all answered. */
export async function sendDueWebhooks({ wait = true } = {}): Promise<number> {
  const claimed = await claimDue();
  const sent = claimed.map(
    (delivery) =>
      new Promise<void>((done) => {
        inBackground("webhook", () => send(delivery).finally(done));
      })
  );
  if (wait) await Promise.all(sent);
  else for (const one of sent) void one.then(runSoon);
  return claimed.length;
}

/**
 * Sends one row right now, whatever its state, and returns how it went: for
 * the dashboard's "Send again" and "Send a test".
 */
export async function sendNow(
  tenantId: string,
  deliveryId: string
): Promise<WebhookDelivery | null> {
  const ofTenant = and(
    eq(webhookDeliveries.id, deliveryId),
    eq(webhookDeliveries.tenantId, tenantId)
  );
  const [row] = await adminDb
    .update(webhookDeliveries)
    .set({
      attempts: sql`${webhookDeliveries.attempts} + 1`,
      status: "pending",
      nextAttemptAt: CLAIM,
    })
    .where(ofTenant)
    .returning();
  if (!row) return null;
  const [endpoint] = await adminDb
    .select({
      url: webhookEndpoints.url,
      secretEncrypted: webhookEndpoints.secretEncrypted,
    })
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.id, row.endpointId));
  if (!endpoint) return null;
  await send({ ...row, ...endpoint });
  const [now] = await adminDb.select().from(webhookDeliveries).where(ofTenant);
  return now ?? null;
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

/** Until nothing is due, or all places are taken. */
async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (timer && (await sendDueWebhooks({ wait: false })) > 0);
  } catch (err) {
    console.error("[webhooks] run failed:", err);
  } finally {
    running = false;
  }
}

/** A place is free: a busy endpoint's next event needn't wait for the timer. */
function runSoon(): void {
  if (timer) void run();
}

export function startWebhookJob(): void {
  timer ??= setInterval(() => void run(), INTERVAL_MS);
}

export function stopWebhookJob(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
