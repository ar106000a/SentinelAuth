/**
 * The dashboard's Webhooks page: /dashboard/webhooks. Events that go out to
 * customers; routes/webhooks.ts takes in those of Paddle.
 */
import { Hono, type Context } from "hono";
import { dashboardAuth } from "../middleware/dashboard-auth";
import {
  addWebhook,
  changeWebhook,
  deleteWebhook,
  listDeliveries,
  listWebhooks,
  resendDelivery,
  sendTest,
} from "../services/webhook-endpoints.service";
import { WEBHOOK_EVENTS } from "../services/webhook-events.service";
import { successResponse } from "../utils/response";
import {
  addWebhookSchema,
  changeWebhookSchema,
} from "../validators/webhook.validator";
import { noStore, readBody, visitorFor } from "./two-factor";

const webhooks = new Hono();
const visitor = (c: Context) =>
  visitorFor(c, { tenantId: c.get("tenantId"), userId: null });

webhooks.use("*", dashboardAuth);

webhooks.get("/", async (c) =>
  successResponse(c, {
    endpoints: await listWebhooks(c.get("tenantId")),
    eventTypes: WEBHOOK_EVENTS,
  })
);

webhooks.post("/", noStore, async (c) => {
  const input = await readBody(c, addWebhookSchema);
  return successResponse(
    c,
    await addWebhook(c.get("tenantId"), input, visitor(c)),
    201
  );
});

webhooks.put("/:id", async (c) => {
  const change = await readBody(c, changeWebhookSchema);
  return successResponse(c, {
    endpoint: await changeWebhook(
      c.get("tenantId"),
      c.req.param("id"),
      change,
      visitor(c)
    ),
  });
});

webhooks.delete("/:id", async (c) => {
  await deleteWebhook(c.get("tenantId"), c.req.param("id"), visitor(c));
  return successResponse(c, { message: "Deleted" });
});

webhooks.post("/:id/test", async (c) =>
  successResponse(c, {
    delivery: await sendTest(c.get("tenantId"), c.req.param("id")),
  })
);

webhooks.get("/:id/deliveries", async (c) =>
  successResponse(c, {
    deliveries: await listDeliveries(c.get("tenantId"), c.req.param("id")),
  })
);

webhooks.post("/deliveries/:id/resend", async (c) =>
  successResponse(c, {
    delivery: await resendDelivery(c.get("tenantId"), c.req.param("id")),
  })
);

export default webhooks;
