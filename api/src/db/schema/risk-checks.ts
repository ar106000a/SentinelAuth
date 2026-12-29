import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { tenants } from "./tenants";

/**
 * Sign-ins that apps with their own login asked us to score. The rows with
 * `learned` set are also the user's history: what the next check is compared
 * with. Apart from `users` and `risk_logs`, which hold people who sign in
 * through SentinelAuth.
 */
export const riskChecks = pgTable(
  "risk_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    // The app's own ID for the user. Never an email address.
    userId: text("user_id").notNull(),
    deviceHash: text("device_hash").notNull(),
    ipAddress: text("ip_address").notNull(),
    userAgent: text("user_agent"),
    geoLat: text("geo_lat"),
    geoLng: text("geo_lng"),
    // Null whenever `status` is not "scored".
    score: real("score"),
    status: text("status").notNull(),
    signals: text("signals").array().notNull(),
    missing: text("missing").array().notNull(),
    history: text("history").notNull(),
    // What the engine was given, for looking into a score later.
    features: jsonb("features").$type<Record<string, number | null>>(),
    modelVersion: text("model_version"),
    outcome: text("outcome"),
    outcomeAt: timestamp("outcome_at"),
    learned: boolean("learned").notNull().default(false),
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // The dashboard: one app, newest first.
    index("risk_checks_tenant_created_idx").on(t.tenantId, t.createdAt),
    // Every check looks at the user's last sign-ins.
    index("risk_checks_history_idx")
      .on(t.tenantId, t.userId, t.createdAt)
      .where(sql`${t.learned}`),
    // Searching and deleting a user.
    index("risk_checks_user_idx").on(t.tenantId, t.userId),
    uniqueIndex("risk_checks_idempotency_idx").on(t.tenantId, t.idempotencyKey),
  ]
);

export type RiskCheck = typeof riskChecks.$inferSelect;
