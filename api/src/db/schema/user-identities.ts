import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { tenants } from "./tenants";
import { users } from "./users";

/**
 * External sign-in identities (e.g. a Google account) linked to a user.
 *
 * Keyed by the provider's stable subject id, never the email: emails can
 * change, the subject can't. One provider account maps to one user per
 * tenant. Tenant-isolated by row-level security like the other user tables.
 */
export const userIdentities = pgTable(
  "user_identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    // Email the provider reported at link time (informational only).
    email: text("email"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at"),
  },
  (t) => [
    uniqueIndex("user_identities_tenant_provider_subject_unique").on(
      t.tenantId,
      t.provider,
      t.subject
    ),
    index("user_identities_user_id_idx").on(t.userId),
  ]
);

export type UserIdentity = typeof userIdentities.$inferSelect;
