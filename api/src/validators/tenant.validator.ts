import { z } from "zod";
import { botCheckTokenSchema } from "./bot-check.validator";

export const MIN_PASSWORD_LENGTH = 12;

/** The app's name. Trimmed first, so spaces don't count towards the length. */
export const tenantNameSchema = z
  .string("Name is required")
  .trim()
  .min(2, "Name must be at least 2 characters long")
  .max(100, "Name must be at most 100 characters long")
  // It ends up in authenticator apps and emails.
  .regex(/^\P{Cc}*$/u, "Name must be a single line of text");

export const updateTenantSchema = z.object({ name: tenantNameSchema });

export const registerTenantSchema = z.object({
  name: tenantNameSchema,
  adminEmail: z.email("Must be a valid Email Address").toLowerCase().trim(),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, "Password must be at least 12 characters long")
    .max(128, "Password must be under 128 characters"),
  botCheckToken: botCheckTokenSchema,
});
export type RegisterTenantInput = z.infer<typeof registerTenantSchema>;

export const verifyEmailSchema = z.object({
  adminEmail: z.email().toLowerCase().trim(),
  otp: z
    .string()
    .length(6, "otp must be exactly 6 digits")
    .regex(/^\d+$/, "OTP must be numeric"),
  // Its rules are checked by the service, which skips them for a password
  // the account already has.
  password: z.string().max(128).optional(),
  name: tenantNameSchema.optional(),
});

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

export const tenantForgotPasswordSchema = z.object({
  adminEmail: z.email().toLowerCase().trim(),
});

export const tenantResetPasswordSchema = z.object({
  adminEmail: z.email().toLowerCase().trim(),
  otp: z
    .string()
    .length(6, "OTP must be exactly 6 digits")
    .regex(/^\d+$/, "OTP must be numeric"),
  newPassword: z.string().min(12).max(128),
});

export type TenantForgotPasswordInput = z.infer<
  typeof tenantForgotPasswordSchema
>;
export type TenantResetPasswordInput = z.infer<
  typeof tenantResetPasswordSchema
>;
