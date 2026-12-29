/** The dashboard's Risk check page: /dashboard/risk-check. */
import { Hono, type Context } from "hono";
import type { z } from "zod";
import { dashboardAuth } from "../middleware/dashboard-auth";
import { deleteRiskUser, reportOutcome } from "../services/risk-check.service";
import {
  getRiskCheckReport,
  listRiskChecks,
} from "../services/risk-check-report.service";
import { ValidationError } from "../utils/error";
import { successResponse } from "../utils/response";
import {
  riskCheckListSchema,
  riskCheckReportSchema,
  riskUserSchema,
} from "../validators/risk.validator";
import { readBody } from "./two-factor";

const report = new Hono();
report.use("*", dashboardAuth);

function readQuery<Schema extends z.ZodType>(c: Context, schema: Schema) {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  return parsed.data;
}

report.get("/", async (c) => {
  const { days } = readQuery(c, riskCheckReportSchema);
  return successResponse(c, await getRiskCheckReport(c.get("tenantId"), days));
});

report.get("/checks", async (c) => {
  const filters = readQuery(c, riskCheckListSchema);
  return successResponse(c, await listRiskChecks(c.get("tenantId"), filters));
});

report.post("/checks/:id/takeover", async (c) => {
  await reportOutcome(c.get("tenantId"), c.req.param("id"), "account_takeover");
  return successResponse(c, { message: "Reported" });
});

report.post("/users/delete", async (c) => {
  const { userId } = await readBody(c, riskUserSchema);
  await deleteRiskUser(c.get("tenantId"), userId);
  return successResponse(c, { message: "Deleted" });
});

export default report;
