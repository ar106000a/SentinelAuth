import { z } from "zod";
import { enteredPasswordSchema, fingerprintSchema } from "./fields";

export const mfaCodeSchema = z.object({
  code: z
    .string()
    .length(6, "Code must be exactly 6 digits")
    .regex(/^\d+$/, "Code must be numeric"),
});

export const mfaDisableSchema = z.object({
  // Checked by the service when the account has a password (accounts
  // created through Google have none).
  password: enteredPasswordSchema.optional(),
  code: z
    .string()
    .length(6, "Code must be exactly 6 digits")
    .regex(/^\d+$/, "Code must be numeric"),
});
export const mfaVerifySchema = z.object({
  sessionChallenge: z.string().length(64, "Invalid session challenge"),
  code: z
    .string()
    .length(6, "Code must be exactly 6 digits")
    .regex(/^\d+$/, "Code must be numeric"),
  fingerprint: fingerprintSchema,
});

export type MfaVerifyInput = z.infer<typeof mfaVerifySchema>;

export type MfaCodeInput = z.infer<typeof mfaCodeSchema>;
export type MfaDisableInput = z.infer<typeof mfaDisableSchema>;
