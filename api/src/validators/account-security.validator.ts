import { z } from "zod";
import { deleteAccountSchema } from "./mfa.validator";

/** The same proof as for deleting the account. Its rules: see proveOwner(). */
export const changePasswordSchema = deleteAccountSchema.extend({
  newPassword: z
    .string("Enter a new password")
    .min(1, "Enter a new password")
    .max(128, "Password must be at most 128 characters"),
});

export const endSessionSchema = z.object({
  sessionId: z.string("sessionId is required"),
});
