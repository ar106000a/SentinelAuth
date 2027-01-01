/**
 * What customers' own servers can hear about. `emitEvent` runs in the
 * transaction of the event, and only writes down what has to be sent:
 * webhook-delivery.service.ts sends it.
 */
import { and, arrayContains, eq } from "drizzle-orm";
import { webhookDeliveries, webhookEndpoints } from "../db/schema";
import type { Db } from "./account";

/** Everything but the user's ID, which each event has. */
interface EventData {
  /** They confirmed their email, or came with Google. Not before: it may be a bot. */
  "user.created": { email: string; method: "password" | "google" };
  "user.deleted": object;
  "user.blocked": object;
  "user.unblocked": object;
  /** They said "This wasn't me" to an email about a new phone. */
  "user.frozen": object;
  "user.password_changed": object;
  "sign_in.succeeded": SignIn & { codeAsked: boolean };
  /** The password was right, and we asked for a code as well. */
  "sign_in.challenged": SignIn & { reason: ChallengeReason };
}
interface SignIn {
  riskScore: number | null;
  ipAddress: string | null;
  userAgent: string | null;
}
type ChallengeReason =
  | "risk"
  | "two_factor"
  | "too_many_sign_ins"
  | "new_device_after_wrong_passwords";

export type WebhookEvent = keyof EventData;

/** In the order the dashboard lists them. */
export const WEBHOOK_EVENTS = [
  "user.created",
  "user.deleted",
  "user.blocked",
  "user.unblocked",
  "user.frozen",
  "user.password_changed",
  "sign_in.succeeded",
  "sign_in.challenged",
] as const satisfies WebhookEvent[];

export const TEST_EVENT = "webhook.test";

export const eventBody = (type: string, data: object): string =>
  JSON.stringify({ type, timestamp: new Date().toISOString(), data });

export async function emitEvent<Type extends WebhookEvent>(
  db: Db,
  { tenantId, userId }: { tenantId: string; userId: string },
  type: Type,
  data: EventData[Type]
): Promise<void> {
  const endpoints = await db
    .select({ id: webhookEndpoints.id })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.tenantId, tenantId),
        eq(webhookEndpoints.enabled, true),
        arrayContains(webhookEndpoints.events, [type])
      )
    );
  if (endpoints.length === 0) return;

  const body = eventBody(type, { userId, ...data });
  await db.insert(webhookDeliveries).values(
    endpoints.map(({ id }) => ({
      tenantId,
      endpointId: id,
      // Deleting a user deletes what belongs to them, but not this.
      userId: type === "user.deleted" ? null : userId,
      eventType: type,
      body,
    }))
  );
}
