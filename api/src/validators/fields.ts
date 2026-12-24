import { z } from "zod";

/** Trimmed first: phones add a space when they fill in an address. */
export const emailSchema = z
  .string("Email is required")
  .trim()
  .pipe(z.email("Must be a valid email address").max(254).toLowerCase());

/** A password someone signs in with. No rules, because it exists already. */
export const enteredPasswordSchema = z
  .string("Password is required")
  .min(1, "Password is required")
  .max(128, "Password must be at most 128 characters long");

/** What the SDK calls a browser: a short hash. */
export const fingerprintSchema = z.string().max(256).nullable().optional();
