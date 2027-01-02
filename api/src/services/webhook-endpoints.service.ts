/** The dashboard's Webhooks page: a customer's endpoints and what was sent. */
import { and, asc, count, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { adminDb } from "../db";
import {
  tenants,
  webhookDeliveries,
  webhookEndpoints,
  type WebhookDelivery,
  type WebhookEndpoint,
} from "../db/schema";
import { newWebhookSecret } from "../lib/webhook-request";
import { encryptPrivateKey } from "../utils/crypto";
import { ConflictError, NotFoundError } from "../utils/error";
import { isUuid } from "../utils/sql";
import type {
  addWebhookSchema,
  changeWebhookSchema,
} from "../validators/webhook.validator";
import { logEvent, type Visitor } from "./account";
import { sendNow } from "./webhook-delivery.service";
import { eventBody, TEST_EVENT } from "./webhook-events.service";

export const MAX_WEBHOOKS = 5;
const LOG_LENGTH = 50;

const shownEndpoint = ({
  id,
  url,
  events,
  enabled,
  turnedOffAt,
  createdAt,
}: WebhookEndpoint) => ({ id, url, events, enabled, turnedOffAt, createdAt });

const shownDelivery = (delivery: WebhookDelivery) => ({
  id: delivery.id,
  eventType: delivery.eventType,
  status: delivery.status,
  attempts: delivery.attempts,
  nextAttemptAt: delivery.status === "pending" ? delivery.nextAttemptAt : null,
  responseStatus: delivery.responseStatus,
  error: delivery.error,
  body: delivery.body,
  createdAt: delivery.createdAt,
  deliveredAt: delivery.deliveredAt,
});

function ownedBy(tenantId: string, id: string) {
  if (!isUuid(id)) throw new NotFoundError("Webhook");
  return and(
    eq(webhookEndpoints.id, id),
    eq(webhookEndpoints.tenantId, tenantId)
  );
}

export async function listWebhooks(tenantId: string) {
  const rows = await adminDb
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.tenantId, tenantId))
    .orderBy(asc(webhookEndpoints.createdAt));
  return rows.map(shownEndpoint);
}

/** The secret can't be seen again. A new one means a new endpoint. */
export async function addWebhook(
  tenantId: string,
  { url, events }: z.infer<typeof addWebhookSchema>,
  visitor: Visitor
) {
  const secret = newWebhookSecret();
  const endpoint = await adminDb.transaction(async (tx) => {
    // Locked, so that two at the same time are counted one after the other.
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for("no key update");
    const [{ existing }] = await tx
      .select({ existing: count() })
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.tenantId, tenantId));
    if (existing >= MAX_WEBHOOKS) {
      throw new ConflictError(
        `An app can have ${MAX_WEBHOOKS} webhooks. Delete one first.`,
        "TOO_MANY_WEBHOOKS"
      );
    }
    const [row] = await tx
      .insert(webhookEndpoints)
      .values({
        tenantId,
        url,
        events,
        secretEncrypted: encryptPrivateKey(secret),
      })
      .returning();
    await logEvent(tx, { tenantId, userId: null }, "webhook_added", visitor, {
      url,
      events,
    });
    return row;
  });
  return { endpoint: shownEndpoint(endpoint), secret };
}

export async function changeWebhook(
  tenantId: string,
  id: string,
  change: z.infer<typeof changeWebhookSchema>,
  visitor: Visitor
) {
  return adminDb.transaction(async (tx) => {
    const [row] = await tx
      .update(webhookEndpoints)
      .set({ ...change, ...(change.enabled && { turnedOffAt: null }) })
      .where(ownedBy(tenantId, id))
      .returning();
    if (!row) throw new NotFoundError("Webhook");
    await logEvent(tx, { tenantId, userId: null }, "webhook_changed", visitor, {
      url: row.url,
      events: row.events,
      enabled: row.enabled,
    });
    return shownEndpoint(row);
  });
}

export async function deleteWebhook(
  tenantId: string,
  id: string,
  visitor: Visitor
): Promise<void> {
  await adminDb.transaction(async (tx) => {
    const [row] = await tx
      .delete(webhookEndpoints)
      .where(ownedBy(tenantId, id))
      .returning({ url: webhookEndpoints.url });
    if (!row) throw new NotFoundError("Webhook");
    await logEvent(
      tx,
      { tenantId, userId: null },
      "webhook_deleted",
      visitor,
      row
    );
  });
}

async function requireWebhook(tenantId: string, id: string): Promise<void> {
  const [row] = await adminDb
    .select({ id: webhookEndpoints.id })
    .from(webhookEndpoints)
    .where(ownedBy(tenantId, id));
  if (!row) throw new NotFoundError("Webhook");
}

/** The latest ones. */
export async function listDeliveries(tenantId: string, endpointId: string) {
  await requireWebhook(tenantId, endpointId);
  const rows = await adminDb
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.endpointId, endpointId))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(LOG_LENGTH);
  return rows.map(shownDelivery);
}

export async function resendDelivery(tenantId: string, deliveryId: string) {
  const sent = isUuid(deliveryId) && (await sendNow(tenantId, deliveryId));
  if (!sent) throw new NotFoundError("Delivery");
  return shownDelivery(sent);
}

export async function sendTest(tenantId: string, endpointId: string) {
  await requireWebhook(tenantId, endpointId);
  const [{ id }] = await adminDb
    .insert(webhookDeliveries)
    .values({
      tenantId,
      endpointId,
      eventType: TEST_EVENT,
      body: eventBody(TEST_EVENT, { message: "It works." }),
      // Sent below, not by the job.
      status: "failed",
    })
    .returning({ id: webhookDeliveries.id });
  return resendDelivery(tenantId, id);
}
