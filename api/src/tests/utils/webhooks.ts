import { eq } from "drizzle-orm";
import { adminDb } from "../../db/index.js";
import { webhookDeliveries, webhookEndpoints } from "../../db/schema/index.js";
import { WEBHOOK_EVENTS } from "../../services/webhook-events.service.js";

/** From here on, the tenant's events are written down. Nothing sends them. */
export async function listen(tenantId: string): Promise<void> {
  await adminDb.insert(webhookEndpoints).values({
    tenantId,
    url: "https://api.example.com/hooks",
    events: [...WEBHOOK_EVENTS],
    secretEncrypted: "unused",
  });
}

export async function heardOf(
  userId: string
): Promise<{ type: string; data: Record<string, unknown> }[]> {
  const rows = await adminDb
    .select({ body: webhookDeliveries.body })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.userId, userId))
    .orderBy(webhookDeliveries.createdAt);
  return rows.map(({ body }) => JSON.parse(body));
}
