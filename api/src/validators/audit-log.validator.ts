import { z } from "zod";

// Event types are open-ended (new features add new ones), so they are
// validated by shape rather than a fixed list; the dashboard asks
// GET /dashboard/audit-logs/event-types for the ones a tenant actually has.
const eventTypeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/, "Invalid event type");

const booleanString = z
  .enum(["true", "false"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "true"));

export const auditLogQuerySchema = z.object({
  /** One type, or several separated by commas. */
  eventType: z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined
    )
    .pipe(z.array(eventTypeSchema).max(100).optional()),
  fromDate: z.iso
    .datetime()
    .optional()
    .transform((v) => (v ? new Date(v) : undefined)),
  toDate: z.iso
    .datetime()
    .optional()
    .transform((v) => (v ? new Date(v) : undefined)),
  /** Case-insensitive substring of the user's email. */
  user: z.string().trim().max(254).optional(),
  /** IP address prefix, e.g. "203.0.113." */
  ip: z.string().trim().max(64).optional(),
  minRisk: z.coerce.number().min(0).max(1).optional(),
  mfa: booleanString,
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;
