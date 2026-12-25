import type { Context, Next } from "hono";
import { findOwner } from "../services/owner.service";
import { ForbiddenError, NotFoundError } from "../utils/error";

/**
 * Runs after dashboardAuth. To every other customer the owner page doesn't
 * exist. The owner needs two-factor: a password alone must not be enough to
 * get at everyone's accounts.
 */
export async function ownerAuth(c: Context, next: Next) {
  const owner = await findOwner(c.get("tenantId"));
  if (!owner) throw new NotFoundError("Route");
  if (!owner.mfaEnabled || !owner.mfaSecret) {
    throw new ForbiddenError(
      "Turn on two-factor authentication in Settings first.",
      "OWNER_NEEDS_TWO_FACTOR"
    );
  }
  c.set("ownerMfaSecret", owner.mfaSecret);
  await next();
}
