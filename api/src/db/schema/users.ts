import { pgTable, uuid, text, timestamp, boolean } from "drizzle-orm/pg-core";
import { tenants } from "./tenants";
import { jsonb } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  // Null for accounts that only sign in with Google (a password can be set
  // later through password reset).
  passwordHash: text("password_hash"),
  isVerified: boolean("is_verified").notNull().default(false),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  mfaSecret: text("mfa_secret"),
  // Someone reported a change to the account that wasn't theirs. Nobody can
  // sign in until the app's owner has sorted it out.
  frozenAt: timestamp("frozen_at"),
  // The app's owner keeps this user out, until they say otherwise.
  blockedAt: timestamp("blocked_at"),
  lastLoginAt: timestamp("last_login_at"),
  lastLoginIp: text("last_login_ip"),
  lastLoginLat: text("last_login_lat"),
  lastLoginLng: text("last_login_lng"),
  loginHourProfile: jsonb("login_hour_profile"), // nullable, 24-element number array
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
