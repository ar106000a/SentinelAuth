/**
 * The risk check API, for apps that keep their own login. Called by the app's
 * server only. User IDs come in the body, never in the address: our request
 * log prints addresses.
 */
import { Hono } from "hono";
import {
  checkSignIn,
  deleteRiskUser,
  reportFailure,
  reportOutcome,
} from "../services/risk-check.service";
import { ForbiddenError, ValidationError } from "../utils/error";
import { successResponse } from "../utils/response";
import {
  idempotencyKeySchema,
  riskCheckSchema,
  riskOutcomeSchema,
  riskUserSchema,
} from "../validators/risk.validator";
import { readBody } from "./two-factor";

const risk = new Hono();

risk.use("*", async (c, next) => {
  if (!c.get("isTenantServer")) {
    throw new ForbiddenError(
      "The risk check only works from your server, with a secret key that was never used in a browser. Roll the secret key in the dashboard if yours was.",
      "SECRET_KEY_REQUIRED"
    );
  }
  await next();
});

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
