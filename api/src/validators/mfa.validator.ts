import { z } from "zod";
import { enteredPasswordSchema, fingerprintSchema } from "./fields";

const code = z
  .string()
  .length(6, "Code must be exactly 6 digits")
  .regex(/^\d+$/, "Code must be numeric");

/** Any text: whether it could be a code at all is part of the check. */
const recoveryCode = z.string().min(1, "Enter a recovery code").max(100);
const setupToken = z
  .string("This app needs a newer version of the SentinelAuth SDK.")
  .length(64, "Invalid setup token");
const sessionChallenge = z.string().length(64, "Invalid session challenge");

// Which of these an account needs is up to proveOwner().
const proof = {
  password: enteredPasswordSchema.optional(),
  emailCode: code.optional(),
};

export const mfaSetupSchema = z.object(proof);
export const mfaChangeSchema = z.object({ ...proof, code });
/** Whether a code is needed depends on the account, see proveOwner(). */
export const deleteAccountSchema = z.object({
  ...proof,
  code: code.optional(),
});
export const mfaConfirmSchema = z.object({ setupToken, code });
export const mfaFinishSchema = z.object({
  setupToken,
  fingerprint: fingerprintSchema,
});
export const mfaVerifySchema = z
  .object({
    sessionChallenge,
    code: code.optional(),
    recoveryCode: recoveryCode.optional(),
    fingerprint: fingerprintSchema,
  })
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    message: "Send either a code or a recovery code",
  });
export const mfaResendSchema = z.object({ sessionChallenge });
export const mfaRecoverSchema = z.object({ sessionChallenge, recoveryCode });
export const securityLinkSchema = z.object({
  token: z.string().max(200),
});
/** The customer's own proof, to change something for one of their users. */
export const customerProofSchema = z.object({
  password: enteredPasswordSchema.optional(),
  code: code.optional(),
});
