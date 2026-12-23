import { z } from "zod";
import { MAX_TURNSTILE_TOKEN_LENGTH } from "../lib/turnstile";

/** The answer the sign-up form got from the bot check. */
export const botCheckTokenSchema = z
  .string()
  .max(MAX_TURNSTILE_TOKEN_LENGTH)
  .optional();

export const botCheckUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    siteKey: z.string().max(200).nullable().optional(),
    secretKey: z.string().max(200).optional(),
  })
  .strict();
