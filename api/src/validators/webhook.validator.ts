import { z } from "zod";
import { isWebhookUrl } from "../lib/webhook-request";
import { WEBHOOK_EVENTS } from "../services/webhook-events.service";

const url = z
  .string()
  .trim()
  .max(2048)
  .refine(
    isWebhookUrl,
    "Enter a public https:// address, without a port or a password in it"
  );
const events = z
  .array(z.enum(WEBHOOK_EVENTS))
  .min(1, "Choose at least one event")
  .transform((chosen) => WEBHOOK_EVENTS.filter((e) => chosen.includes(e)));

export const addWebhookSchema = z.object({ url, events }).strict();
export const changeWebhookSchema = z
  .object({ url, events, enabled: z.boolean() })
  .partial()
  .strict()
  .refine((change) => Object.keys(change).length > 0, "Nothing to change");
