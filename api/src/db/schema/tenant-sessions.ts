import { pgTable, uuid, text, timestamp, index } from "drizzle-orm/pg-core";
import { tenants } from "./tenants";

export const tenantSessions = pgTable(
  "tenant_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("tenant_sessions_tenant_idx").on(t.tenantId)]
);

export type TenantSession = typeof tenantSessions.$inferSelect;
export type NewTenantSession = typeof tenantSessions.$inferInsert;
