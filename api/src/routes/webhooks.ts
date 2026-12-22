/**
 * Webhooks from outside services. No tenant or dashboard auth: each handler
 * verifies the sender's signature over the raw body before reading it.
 */
import { Hono } from "hono";
import {
  applyPaddleEvent,
  verifyPaddleSignature,
} from "../services/paddle.service";
import { successResponse } from "../utils/response";

const webhooks = new Hono();

// A failure answers non-2xx, so Paddle sends the event again later.
webhooks.post("/paddle", async (c) => {
  const rawBody = await c.req.text();
  verifyPaddleSignature(rawBody, c.req.header("Paddle-Signature"));
  await applyPaddleEvent(JSON.parse(rawBody));
  return successResponse(c, { received: true }, 200);
});

export default webhooks;
