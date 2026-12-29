import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { tenants } from "./tenants";
import { users } from "./users";

/** What a tenant used in one UTC calendar month ("YYYY-MM"). */
export const tenantUsage = pgTable(
  "tenant_usage",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    // Emails sent to the tenant's users (mail to the tenant is not counted).
    emails: integer("emails").notNull().default(0),
    // Emails over the limit that the tenant agreed to pay for, and how many of
    // them were already sent to Paddle to charge.
    extraEmails: integer("extra_emails").notNull().default(0),
    extraEmailsCharged: integer("extra_emails_charged").notNull().default(0),
    extraChargeTriedAt: timestamp("extra_charge_tried_at", {
      withTimezone: true,
    }),
    // Distinct users who completed a sign-in. Kept as a number so it stays
    // right after a user is deleted.
    activeUsers: integer("active_users").notNull().default(0),
    // Sign-ins scored through the risk check API.
    riskChecks: integer("risk_checks").notNull().default(0),
    // Highest limit warning already emailed this month: 0, 80 or 100.
    emailsWarned: integer("emails_warned").notNull().default(0),
    usersWarned: integer("users_warned").notNull().default(0),
    extraWarned: integer("extra_warned").notNull().default(0),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.month] })]
);

/**
 * Who was already counted this month. Only needed to count each user once;
 * old months are purged by the billing job.
 */
export const usageActiveUsers = pgTable(
  "usage_active_users",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.month, t.userId] }),
    index("usage_active_users_user_id_idx").on(t.userId),
  ]
);

export type TenantUsage = typeof tenantUsage.$inferSelect;
