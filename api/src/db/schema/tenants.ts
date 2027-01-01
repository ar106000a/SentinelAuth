import { sql } from "drizzle-orm";
import {
  boolean,
  integer,
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { generatePublishableKey } from "../../lib/api-keys";

export type DomainStatus =
  | "none"
  | "pending"
  | "verified"
  | "active"
  | "degraded";
export type TokenTransportChoice = "body" | "cookie";

export type PlanId = "free" | "pro" | "custom";
export type PlanSource = "paddle" | "manual";

export interface TenantSettingsJson {
  riskThreshold: number;
  failOpen: boolean;
  allowedOrigins?: string[];
  /** Bundle ids and package names of the customer's mobile apps. */
  mobileApps?: string[];
  tokenTransport?: TokenTransportChoice;
}

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    adminEmail: text("admin_email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    publicKey: text("public_key").notNull(),
    secretKeyHash: text("secret_key_hash").notNull().unique(),
    // Browser key (pk_…). Public by design; see generatePublishableKey.
    publishableKey: text("publishable_key")
      .notNull()
      .unique()
      .$defaultFn(generatePublishableKey),
    // After a roll, the previous key keeps working until *_expires_at so the
    // tenant can update their app without downtime.
    previousSecretKeyHash: text("previous_secret_key_hash"),
    previousSecretKeyExpiresAt: timestamp("previous_secret_key_expires_at"),
    previousPublishableKey: text("previous_publishable_key"),
    previousPublishableKeyExpiresAt: timestamp(
      "previous_publishable_key_expires_at"
    ),
    // Until this time a secret (or pre-split) key is still accepted from
    // browsers, so tenants created before the split can migrate. Null: never.
    legacyKeysUntil: timestamp("legacy_keys_until"),
    // Last time a secret key arrived from a browser (drives a dashboard
    // warning). Updated at most hourly.
    legacyBrowserUseAt: timestamp("legacy_browser_use_at"),
    // Sign in with Google for the tenant's end users. With no client id of
    // their own, the tenant uses SentinelAuth's shared Google client (beta).
    googleEnabled: boolean("google_enabled").notNull().default(false),
    googleClientId: text("google_client_id"),
    // AES-encrypted with MASTER_ENCRYPTION_KEY, like the signing key.
    googleClientSecretEncrypted: text("google_client_secret_encrypted"),
    // Bot check on the app's sign-ups, with the tenant's own Cloudflare
    // Turnstile keys. The secret key is encrypted like the one above.
    botCheckEnabled: boolean("bot_check_enabled").notNull().default(false),
    turnstileSiteKey: text("turnstile_site_key"),
    turnstileSecretEncrypted: text("turnstile_secret_encrypted"),
    settings: jsonb("settings")
      .$type<TenantSettingsJson>()
      .notNull()
      .default({ riskThreshold: 0.7, failOpen: true, tokenTransport: "body" }),
    isVerified: boolean("is_verified").notNull().default(false),
    // Two-factor authentication for the customer's own dashboard login. The
    // secret is encrypted like the signing key.
    mfaEnabled: boolean("mfa_enabled").notNull().default(false),
    mfaSecret: text("mfa_secret"),
    // As for users. Stops dashboard logins only, never the customer's app.
    frozenAt: timestamp("frozen_at"),
    // The customer lost their phone and their recovery codes: when we were
    // asked to turn two-factor off. See scripts/customer-2fa.ts.
    mfaResetRequestedAt: timestamp("mfa_reset_requested_at"),
    // Set by us on the owner page. Suspended: nobody can sign in to the app or
    // the dashboard until we undo it. Closed: the same, and everything is
    // deleted after ACCOUNT_DELETION_DAYS.
    suspendedAt: timestamp("suspended_at"),
    closedAt: timestamp("closed_at"),
    privateKeyEncrypted: text("private_key_encrypted")
      .notNull()
      .default("sample"),
    // Not globally unique: several tenants may hold a pending claim, so nobody
    // can squat a domain they don't control. Ownership is exclusive only once
    // DNS proves it (see tenants_custom_domain_owned_unique below).
    customDomain: text("custom_domain"),
    domainStatus: text("domain_status")
      .$type<DomainStatus>()
      .notNull()
      .default("none"),
    domainVerificationToken: text("domain_verification_token"),
    domainVerifiedAt: timestamp("domain_verified_at"),
    domainCheckedAt: timestamp("domain_checked_at"),
    // Consecutive failed background re-verifications (Section 7.10).
    domainCheckFailures: integer("domain_check_failures").notNull().default(0),
    transportVersion: integer("transport_version").notNull().default(1),
    // ── Plan and billing (services/billing.service.ts) ──
    plan: text("plan").$type<PlanId>().notNull().default("free"),
    // Who set the plan: Paddle's webhooks or the operator's plan script.
    planSource: text("plan_source").$type<PlanSource>(),
    // Limits agreed with an app on the Custom plan.
    customActiveUsers: integer("custom_active_users"),
    customEmails: integer("custom_emails"),
    // The most a Pro app agreed to pay a month for emails over its limit, in
    // whole US dollars. Null: extra emails are off.
    extraEmailsCapUsd: integer("extra_emails_cap_usd"),
    // One of the first apps of the beta: founding discount on Pro.
    founding: boolean("founding").notNull().default(false),
    foundingDiscountUsedAt: timestamp("founding_discount_used_at"),
    // Date the beta-end email promised this tenant. Limits never start
    // earlier. Null: not told yet.
    limitsStartAt: timestamp("limits_start_at"),
    paddleCustomerId: text("paddle_customer_id"),
    paddleSubscriptionId: text("paddle_subscription_id").unique(),
    paddleStatus: text("paddle_status"),
    // When the last applied Paddle event happened; older ones are ignored.
    paddleEventAt: timestamp("paddle_event_at", { withTimezone: true }),
    planRenewsAt: timestamp("plan_renews_at", { withTimezone: true }),
    // Set when a subscription is due to be cancelled at the period's end.
    planEndsAt: timestamp("plan_ends_at", { withTimezone: true }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("tenants_previous_secret_key_hash_idx").on(t.previousSecretKeyHash),
    index("tenants_previous_publishable_key_idx").on(t.previousPublishableKey),
    uniqueIndex("tenants_custom_domain_owned_unique")
      .on(t.customDomain)
      .where(sql`${t.domainStatus} in ('verified', 'active', 'degraded')`),
  ]
);

export type Tenant = typeof tenants.$inferSelect;
export type NewTenant = typeof tenants.$inferInsert;
