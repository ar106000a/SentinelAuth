import { z } from "zod";
import { plainIp } from "../lib/client-ip";

// Postgres can't store a null character, and nobody means the others.
// eslint-disable-next-line no-control-regex -- that is what it looks for
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const allControlCharacters = new RegExp(CONTROL_CHARACTERS, "g");

/** The app's own ID for its user: text, or a number as many databases use. */
export const riskUserIdSchema = z
  .union(
    [z.string(), z.number().int()],
    "userId is required: your own ID for the user, as text or a whole number"
  )
  .transform(String)
  .pipe(
    z
      .string()
      .min(1, "userId can't be empty")
      .max(128, "userId can have at most 128 characters")
      .refine(
        (id) => !CONTROL_CHARACTERS.test(id),
        "userId can't contain control characters"
      )
      .refine(
        (id) => !id.includes("@"),
        "userId looks like an email address. Send your own ID for the user, or a hash"
      )
  );

export const riskUserSchema = z.object({ userId: riskUserIdSchema });

const DEVICE_ID_HELP =
  "deviceId must be a random ID of 16 to 128 characters that your server keeps in the visitor's browser or app";

export const riskCheckSchema = riskUserSchema.extend({
  deviceId: z
    .string(DEVICE_ID_HELP)
    .min(16, DEVICE_ID_HELP)
    .max(128, DEVICE_ID_HELP),
  ip: z
    .string("ip is required: the visitor's IP address")
    .max(64, "ip must be one IP address")
    .transform((text, ctx) => {
      const ip = plainIp(text);
      if (ip === null) {
        ctx.addIssue({ code: "custom", message: "ip must be one IP address" });
        return z.NEVER;
      }
      return ip;
    }),
  userAgent: z
    .string("userAgent must be text")
    .nullish()
    .transform(
      (text) => text?.replace(allControlCharacters, "").slice(0, 512) || null
    ),
  completed: z.boolean("completed must be true or false").default(false),
});

export type RiskCheckInput = z.output<typeof riskCheckSchema>;

export const idempotencyKeySchema = z
  .string()
  .min(1, "Idempotency-Key can't be empty")
  .max(128, "Idempotency-Key can have at most 128 characters")
  .optional();

export const RISK_OUTCOMES = [
  "completed",
  "challenge_passed",
  "challenge_failed",
  "account_takeover",
] as const;
export type RiskOutcome = (typeof RISK_OUTCOMES)[number];

export const riskOutcomeSchema = z.object({
  outcome: z.enum(
    RISK_OUTCOMES,
    `outcome must be one of: ${RISK_OUTCOMES.join(", ")}`
  ),
});

/** The dashboard's list of checks. */
export const riskCheckListSchema = z.object({
  /** How the user's ID starts. */
  user: z.string().max(128).optional(),
  minScore: z.coerce.number().min(0).max(1).optional(),
  outcome: z.enum([...RISK_OUTCOMES, "none"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const riskCheckReportSchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});
