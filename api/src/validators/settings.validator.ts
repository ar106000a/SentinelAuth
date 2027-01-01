import z from "zod";
import { APP_ID_PATTERN } from "../lib/mobile-apps";

export const allowedOriginSchema = z
  .string()
  .max(255)
  .transform((val, ctx) => {
    const trimmed = val.trim();
    if (trimmed.includes("*")) {
      ctx.addIssue({
        code: "custom",
        message: "Wildcards are not allowed in origins",
      });
      return z.NEVER;
    }
    try {
      const url = new URL(trimmed);
      const isLocalhost =
        url.hostname === "localhost" || url.hostname === "127.0.0.1";
      if (
        url.protocol !== "https:" &&
        !(url.protocol === "http:" && isLocalhost)
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Origin must use https (http is only allowed for localhost and 127.0.0.1)",
        });
        return z.NEVER;
      }
      if (url.username || url.password || url.search || url.hash) {
        ctx.addIssue({
          code: "custom",
          message: "Origin must be scheme://host[:port] only",
        });
        return z.NEVER;
      }
      if (url.pathname !== "/" && url.pathname !== "") {
        ctx.addIssue({
          code: "custom",
          message: "Origin must not include a path",
        });
        return z.NEVER;
      }
      return url.origin.toLowerCase();
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Invalid origin URL",
      });
      return z.NEVER;
    }
  });

/**
 * An iOS bundle id or Android package name. Two that differ only in case count
 * as one: Apple treats them as the same.
 */
const mobileAppsSchema = z
  .array(
    z
      .string()
      .trim()
      .max(155, "An app id has at most 155 characters")
      .regex(
        APP_ID_PATTERN,
        "Enter the app's bundle id or package name, like com.example.game"
      )
  )
  .max(20, "At most 20 mobile apps")
  .transform((ids) =>
    ids.filter(
      (id, i) =>
        ids.findIndex((other) => other.toLowerCase() === id.toLowerCase()) === i
    )
  );

export const updateSettingsSchema = z
  .object({
    riskThreshold: z
      .number()
      .min(0, "riskThreshold must be at least 0.0")
      .max(1, "riskThreshold must be at most 1.0")
      .optional(),
    failOpen: z.boolean().optional(),
    allowedOrigins: z
      .array(allowedOriginSchema)
      .max(100, "At most 100 allowed origins")
      .optional(),
    mobileApps: mobileAppsSchema.optional(),
    tokenTransport: z.enum(["body", "cookie"]).optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one setting must be provided"
  );

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
