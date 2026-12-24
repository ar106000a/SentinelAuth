import { sql } from "drizzle-orm";
import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { tenants } from "./tenants";
import { users } from "./users";

/**
 * The recovery codes an account can use now, used ones included. No user: the
 * customer's own dashboard login. Making new codes replaces them all.
 */
export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    // Codes made together. Part of the hash, see lib/recovery-codes.ts.
    setId: uuid("set_id").notNull(),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("recovery_codes_account_idx").on(t.tenantId, t.userId)]
);

/**
 * setup: turning two-factor on. codes: new recovery codes. recovery: a new
 * phone, after signing in with a recovery code.
 */
export type EnrollmentPurpose = "setup" | "codes" | "recovery";

/**
 * A change to two-factor that isn't finished. Nothing here counts until its
 * owner has confirmed that they saved the recovery codes, so what they use now
 * keeps working until then.
 */
export const mfaEnrollments = pgTable(
  "mfa_enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    purpose: text("purpose").$type<EnrollmentPurpose>().notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    // The new authenticator secret, encrypted. Null when only codes change.
    secretEncrypted: text("secret_encrypted"),
    // The new recovery codes, once the app's code was right.
    setId: uuid("set_id"),
    codeHashes: text("code_hashes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // recovery: the sign-in it belongs to and the code that will be used up.
    challengeId: uuid("challenge_id"),
    recoveryCodeId: uuid("recovery_code_id"),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("mfa_enrollments_account_idx").on(t.tenantId, t.userId)]
);

export type RecoveryCode = typeof recoveryCodes.$inferSelect;
export type MfaEnrollment = typeof mfaEnrollments.$inferSelect;
