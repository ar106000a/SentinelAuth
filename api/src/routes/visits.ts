import { Hono } from "hono";
import { clientIp, userAgent } from "../lib/client-ip";
import { countVisit } from "../services/visits.service";
import { successResponse } from "../utils/response";

/**
 * Our own website reports that a page was opened. Sent as plain text, which a
 * browser may send to another address without asking first. The answer is the
 * same whether or not it counted.
 */
const visits = new Hono();

visits.post("/", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    page?: unknown;
  } | null;
  await countVisit(body?.page, clientIp(c), userAgent(c));
  return successResponse(c, {}, 200);
});

export default visits;
