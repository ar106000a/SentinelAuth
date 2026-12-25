import { z } from "zod";
import { fingerprintSchema } from "./fields";

export const oauthExchangeSchema = z.object({
  code: z.string().min(20).max(200),
  // RFC 7636: 43–128 characters from the unreserved set.
  codeVerifier: z
    .string()
    .regex(/^[A-Za-z0-9._~-]{43,128}$/, "Invalid code verifier"),
  fingerprint: fingerprintSchema,
});

export const googleSignInUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    clientId: z.string().max(200).nullable().optional(),
    clientSecret: z.string().max(200).optional(),
  })
  .strict();
