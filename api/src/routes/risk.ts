/**
 * The risk check API, for apps that keep their own login. Called by the app's
 * server only. User IDs come in the body, never in the address: our request
 * log prints addresses.
 */
import { Hono } from "hono";
import { tenantServerOnly } from "../middleware/tenant-server";
import {
  checkSignIn,
  deleteRiskUser,
  reportFailure,
  reportOutcome,
} from "../services/risk-check.service";
import { ValidationError } from "../utils/error";
import { successResponse } from "../utils/response";
import {
  idempotencyKeySchema,
  riskCheckSchema,
  riskOutcomeSchema,
  riskUserSchema,
} from "../validators/risk.validator";
import { readBody } from "./two-factor";

const risk = new Hono();

risk.use("*", tenantServerOnly("The risk check"));

risk.post("/checks", async (c) => {
  const input = await readBody(c, riskCheckSchema);
  const key = idempotencyKeySchema.safeParse(c.req.header("Idempotency-Key"));
  if (!key.success) throw new ValidationError(key.error.issues[0].message);
  const result = await checkSignIn(c.get("tenantId"), input, {
    idempotencyKey: key.data,
    traceId: c.get("requestId"),
  });
  return successResponse(c, result);
});

risk.post("/checks/:id/outcome", async (c) => {
  const { outcome } = await readBody(c, riskOutcomeSchema);
  await reportOutcome(c.get("tenantId"), c.req.param("id"), outcome);
  return c.body(null, 204);
});

risk.post("/failures", async (c) => {
  const { userId } = await readBody(c, riskUserSchema);
  await reportFailure(c.get("tenantId"), userId);
  return c.body(null, 204);
});

risk.post("/users/delete", async (c) => {
  const { userId } = await readBody(c, riskUserSchema);
  await deleteRiskUser(c.get("tenantId"), userId);
  return c.body(null, 204);
});

export default risk;
