/**
 * Getting a customer back into their dashboard. Used by us only, through
 * scripts/customer-2fa.ts, after checking who is asking: there is no way to
 * start any of this from outside.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { adminDb } from "../db";
import { otpTokens, tenants, type Tenant } from "../db/schema";
import { ValidationError } from "../utils/error";
import { logEvent, ownedBy, type Db } from "./account";
import { sendSecurityNotice } from "./email.service";
import { makeSecurityLink, resetTwoFactor } from "./two-factor.service";

const HOUR = 60 * 60 * 1000;
/** Time for the owner to see the email and stop a request that isn't theirs. */
const WAIT = 72 * HOUR;
const REQUEST_LIFETIME = 14 * 24 * HOUR;

export async function findCustomer(adminEmail: string): Promise<Tenant> {
  const [tenant] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.adminEmail, adminEmail.trim().toLowerCase()));
  if (!tenant) throw new ValidationError(`No customer with ${adminEmail}`);
  return tenant;
}

/** They lost phone and codes: tells the owner, and starts the 72 hours. */
export async function requestCustomerReset(adminEmail: string): Promise<Date> {
  const tenant = await findCustomer(adminEmail);
  if (tenant.frozenAt) {
    throw new ValidationError("The account is frozen: use unfreeze.");
  }
  if (!tenant.mfaEnabled) {
    throw new ValidationError("Two-factor is off for this customer.");
  }
  const account = { tenantId: tenant.id, userId: null };
  const now = new Date();
  await adminDb.transaction(async (tx) => {
    await tx
      .update(tenants)
      .set({ mfaResetRequestedAt: now })
      .where(eq(tenants.id, tenant.id));
    await tx
      .update(otpTokens)
      .set({ usedAt: now })
      .where(
        and(
          ownedBy(otpTokens, account),
          inArray(otpTokens.type, ["mfa_reset_cancel"]),
          isNull(otpTokens.usedAt)
        )
      );
    const link = await makeSecurityLink(
      tx,
      account,
      "mfa_reset_cancel",
      REQUEST_LIFETIME
    );
    await logEvent(tx, account, "mfa_reset_requested");
    // Inside: if the owner can't be told, there is no request.
    await sendSecurityNotice(tenant.adminEmail, {
      kind: "reset_requested",
      appName: null,
      at: now,
      ipAddress: null,
      link,
    });
  });
  return new Date(now.getTime() + WAIT);
}

/** Refuses unless a request is at least 72 hours old and nobody stopped it. */
async function checkRequest(db: Db, tenantId: string): Promise<void> {
  const [row] = await db
    .select({ at: tenants.mfaResetRequestedAt })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  const age = row.at ? Date.now() - row.at.getTime() : Infinity;
  if (age > REQUEST_LIFETIME) {
    throw new ValidationError(
      "There is no open request: none was made, it was stopped, or it is older than 14 days."
    );
  }
  if (age < WAIT) {
    const until = new Date(row.at!.getTime() + WAIT).toISOString();
    throw new ValidationError(`The 72 hours aren't over. Wait until ${until}.`);
  }
}

/** Two-factor off, and the owner needs a new password from their mailbox. */
export async function finishCustomerReset(adminEmail: string): Promise<void> {
  const tenant = await findCustomer(adminEmail);
  await resetTwoFactor(
    { tenantId: tenant.id, userId: null },
    { newPassword: true, check: (db) => checkRequest(db, tenant.id) }
  );
}

/** The same at once, for an account that is frozen: nobody can use it. */
export async function unfreezeCustomer(adminEmail: string): Promise<void> {
  const tenant = await findCustomer(adminEmail);
  if (!tenant.frozenAt) throw new ValidationError("The account isn't frozen.");
  await resetTwoFactor({ tenantId: tenant.id, userId: null });
}
