import { Hono, type Context } from "hono";
import { dashboardAuth } from "../middleware/dashboard-auth";
import { ownerAuth } from "../middleware/owner-auth";
import {
  ACCOUNT_CHANGES,
  changeAccount,
  checkOwnerCode,
  exportUsers,
  getOwnerOverview,
  listAccounts,
} from "../services/owner.service";
import { ValidationError } from "../utils/error";
import { successResponse } from "../utils/response";
import {
  accountListQuerySchema,
  ownerCodeSchema,
} from "../validators/owner.validator";
import { noStore, readBody } from "./two-factor";

/** /dashboard/owner: customers' accounts, for the owner of this server only. */
const owner = new Hono();

owner.use("*", noStore, dashboardAuth, ownerAuth);

/** A fresh code each time, so an open session alone can't change anything. */
async function takeCode(c: Context): Promise<void> {
  const { code } = await readBody(c, ownerCodeSchema);
  await checkOwnerCode(c.get("tenantId"), c.get("ownerMfaSecret"), code);
}

owner.get("/overview", async (c) =>
  successResponse(c, await getOwnerOverview(), 200)
);

owner.get("/accounts", async (c) => {
  const parsed = accountListQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  return successResponse(c, await listAccounts(parsed.data), 200);
});

for (const change of ACCOUNT_CHANGES) {
  owner.post(`/accounts/:id/${change}`, async (c) => {
    await takeCode(c);
    return successResponse(c, await changeAccount(c.req.param("id"), change));
  });
}

owner.post("/accounts/:id/export", async (c) => {
  await takeCode(c);
  return successResponse(c, await exportUsers(c.req.param("id")), 200);
});

export default owner;
