import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { z } from "zod";
import { clientIp, userAgent, visitorIp } from "../lib/client-ip";
import type { Account, Visitor } from "../services/account";
import {
  confirmSetup,
  finishSetup,
  getTwoFactorStatus,
  sendProofCode,
  startNewCodes,
  startSetup,
  turnOff,
} from "../services/two-factor.service";
import { ValidationError } from "../utils/error";
import { successResponse } from "../utils/response";
import {
  mfaChangeSchema,
  mfaConfirmSchema,
  mfaFinishSchema,
  mfaSetupSchema,
} from "../validators/mfa.validator";

/** The request's JSON body, checked against `schema`. */
export async function readBody<Schema extends z.ZodType>(
  c: Context,
  schema: Schema
): Promise<z.output<Schema>> {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  return parsed.data;
}

/** The answers hold secrets and recovery codes: nothing may keep a copy. */
export const noStore: MiddlewareHandler = async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
};

/** Who asks. Customers call the API from our dashboard, users from an app. */
export const visitorFor = (c: Context, { userId }: Account): Visitor => ({
  ipAddress: userId === null ? clientIp(c) : visitorIp(c),
  userAgent: userAgent(c),
});

/**
 * Two-factor settings, the same for an app's users and for customers' own
 * dashboard logins. `signedIn` checks the session, `accountOf` says whose it is.
 */
export function twoFactorSettings(
  signedIn: MiddlewareHandler,
  accountOf: (c: Context) => Account
): Hono {
  const routes = new Hono();
  const visitor = (c: Context) => visitorFor(c, accountOf(c));

  // The access token doesn't carry the MFA flag, so apps ask for it here.
  routes.get("/status", signedIn, async (c) =>
    successResponse(c, await getTwoFactorStatus(accountOf(c)), 200)
  );

  // For accounts without a password: a code by email takes its place.
  routes.post("/email-code", signedIn, async (c) => {
    await sendProofCode(accountOf(c));
    return successResponse(c, { message: "We emailed you a code" }, 200);
  });

  routes.post("/setup", signedIn, async (c) => {
    const proof = await readBody(c, mfaSetupSchema);
    return successResponse(c, await startSetup(accountOf(c), proof), 200);
  });

  routes.post("/confirm", signedIn, async (c) => {
    const { setupToken, code } = await readBody(c, mfaConfirmSchema);
    const recoveryCodes = await confirmSetup(accountOf(c), setupToken, code);
    return successResponse(c, { recoveryCodes }, 200);
  });

  // The last step of /setup and of /recovery-codes.
  routes.post("/enable", signedIn, async (c) => {
    const { setupToken } = await readBody(c, mfaFinishSchema);
    await finishSetup(accountOf(c), setupToken, visitor(c));
    return successResponse(c, { message: "MFA enabled successfully" }, 200);
  });

  routes.post("/recovery-codes", signedIn, async (c) => {
    const proof = await readBody(c, mfaChangeSchema);
    return successResponse(c, await startNewCodes(accountOf(c), proof), 200);
  });

  routes.post("/disable", signedIn, async (c) => {
    const proof = await readBody(c, mfaChangeSchema);
    await turnOff(accountOf(c), proof, visitor(c));
    return successResponse(c, { message: "MFA disabled successfully" }, 200);
  });

  return routes;
}
