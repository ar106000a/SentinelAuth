/**
 * Loads root `.env` into `process.env`, validates variables with Zod,
 * applies test-mode fallbacks for encryption keys, and exports `env`.
 */

import dotenv from "dotenv";
import path from "path";
import { z } from "zod";

// Load from root .env regardless of where the process starts from
dotenv.config({ path: path.resolve(__dirname, "../../../.env") }); //loading this once and for all

/** An optional variable where an empty string means "not set". */
function optionalText<T extends z.ZodType>(schema: T) {
  return z
    .preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      schema.optional()
    )
    .optional();
}

const envSchema = z.object({
  // Database
  DATABASE_URL: z.url("DATABASE_URL must be a valid URL"),
  DATABASE_APP_URL: z.url("DATABASE_APP_URL must be a valid URL"),
  // Redis
  REDIS_URL: z.url("REDIS_URL must be a valid URL"),

  // API
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  // Security (we'll fill these in Phase 2 — defined now so schema is complete)
  JWT_ACCESS_EXPIRY: z.string().default("15m"),
  JWT_REFRESH_EXPIRY: z.string().default("7d"),
  MFA_OTP_EXPIRY_MINUTES: z.coerce.number().default(10),
  ARGON2_MEMORY_COST: z.coerce.number().default(65536),
  ARGON2_TIME_COST: z.coerce.number().default(3),
  HIBP_TIMEOUT_MS: z.coerce.number().default(5000),
  // Gmail credentials, needed only when EMAIL_TRANSPORT=gmail. Empty values
  // count as unset, so a compose file can pass them through blank.
  GMAIL_CLIENT_ID: optionalText(z.string()),
  GMAIL_CLIENT_SECRET: optionalText(z.string()),
  GMAIL_REFRESH_TOKEN: optionalText(z.string()),
  GMAIL_SENDER: optionalText(z.email("GMAIL_SENDER must be a valid email")),
  // Amazon SES, needed only when EMAIL_TRANSPORT=ses. Credentials come from
  // the standard AWS chain (on EC2: the instance role), never from here.
  EMAIL_FROM: optionalText(z.email("EMAIL_FROM must be a valid email")),
  AWS_REGION: optionalText(z.string()),
  // How one-time codes are delivered. "console" prints them to the API log
  // (local development and offline demos); "gmail" and "ses" send real email.
  // Defaults to gmail in production and console everywhere else.
  EMAIL_TRANSPORT: optionalText(z.enum(["console", "gmail", "ses"])),
  // Master encryption key used to encrypt tenant private keys. Required in non-test envs.
  MASTER_ENCRYPTION_KEY: z
    .string()
    .min(64, "MASTER_ENCRYPTION_KEY must be 32 bytes hex")
    .optional(),
  JWT_ISSUER: z.string().default("sentinelauth"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(64, "JWT_REFRESH_SECRET must be at least 64 chars"),
  COOKIE_SECRET: z.string().min(64, "COOKIE_SECRET must be at least 64 chars"),
  // Domain of the dashboard session cookie. Empty: host-only (recommended
  // when the dashboard reaches the API through its own origin).
  COOKIE_DOMAIN: z.string().default("localhost"),
  AI_ENGINE_URL: z.url().default("http://localhost:8000"),
  // This API's public address, as browsers reach it. Google sends users back
  // to <API_PUBLIC_URL>/oauth/google/callback, so that exact URL must be an
  // authorized redirect URI of every Google client used.
  API_PUBLIC_URL: z
    .url()
    .default("http://localhost:3000")
    .transform((v) => v.replace(/\/+$/, "")),
  // SentinelAuth's shared Google OAuth client, used by tenants that turn on
  // Google sign-in without their own client. Leave empty to require tenants
  // to bring their own.
  GOOGLE_CLIENT_ID: optionalText(z.string()),
  GOOGLE_CLIENT_SECRET: optionalText(z.string()),
  // Cloudflare Turnstile keys for the bot check on SentinelAuth's own sign-up:
  // both or neither. Tenants add their own keys for their apps.
  TURNSTILE_SITE_KEY: optionalText(z.string()),
  TURNSTILE_SECRET_KEY: optionalText(z.string()),
  AI_ENGINE_TIMEOUT_MS: z.coerce.number().default(5000),

  //Deployment_relevant
  TRUSTED_PROXY_HOPS: z.coerce.number().default(0),

  // Browser origins allowed to call /dashboard/* and /tenants/* with the
  // dashboard cookie. Comma-separated.
  DASHBOARD_ORIGINS: z
    .string()
    .default(
      "http://localhost:3001,http://localhost:3002,http://localhost:3003"
    )
    .transform((v) =>
      v
        .split(",")
        .map((o) => o.trim().replace(/\/+$/, ""))
        .filter(Boolean)
    ),

  // ── P0-6: Refresh-token transport ─────────────────────────────────────────
  // 32-byte AES key as 64 hex chars for encrypting grace-window successors.
  REFRESH_SUCCESSOR_ENC_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      "REFRESH_SUCCESSOR_ENC_KEY must be exactly 64 hex characters (32 bytes)"
    )
    .optional(),

  // Refresh idle TTL (e.g. "7d"). How long of inactivity before the family expires.
  REFRESH_IDLE_TTL: z.string().default("7d"),
  // Refresh absolute lifetime (e.g. "30d"). Hard ceiling regardless of activity.
  REFRESH_ABSOLUTE_TTL: z.string().default("30d"),
  // The same two limits for sessions that began in a customer's mobile app.
  MOBILE_REFRESH_IDLE_TTL: z.string().default("90d"),
  MOBILE_REFRESH_ABSOLUTE_TTL: z.string().default("365d"),
  // Grace window in seconds for lost-response idempotency replay.
  REFRESH_GRACE_SECONDS: z.coerce.number().default(10),
  // Days to keep the security log (risk_logs) and remembered devices.
  // The privacy policy states this period: change both together.
  RISK_LOG_RETENTION_DAYS: z.coerce.number().int().min(30).default(365),

  // ── Plans and billing ─────────────────────────────────────────────────────
  // The switch that ends the free beta, e.g. 2027-03-01 (UTC). Empty: beta,
  // nothing is limited or sold. Once set, tenants are emailed, and limits
  // start on this date or 30 days after that email, whichever is later.
  BETA_ENDS_AT: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === "") return undefined;
      const date = new Date(v.trim());
      if (
        !/^\d{4}-\d{2}-\d{2}(T.+)?$/.test(v.trim()) ||
        Number.isNaN(date.getTime())
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "BETA_ENDS_AT must be a date like 2027-03-01",
        });
        return z.NEVER;
      }
      return date;
    }),
  // The admin email of your own dashboard account. That login, and no other,
  // gets the owner page, once it has two-factor on. Empty: nobody does.
  OWNER_EMAIL: optionalText(
    z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email("OWNER_EMAIL must be a valid email"))
  ),
  // Where tenants open the dashboard; used in links in emails to them.
  DASHBOARD_URL: z
    .url()
    .default("http://localhost:3001")
    .transform((v) => v.replace(/\/+$/, "")),
  // Paddle checkout. Set all six or none; without them the dashboard's
  // upgrade button writes to the operator instead. Sandbox or live is read
  // from the API key.
  PADDLE_API_KEY: optionalText(
    z.string().regex(/^pdl_(live|sdbx)_apikey_/, "not a Paddle API key")
  ),
  PADDLE_WEBHOOK_SECRET: optionalText(z.string()),
  PADDLE_CLIENT_TOKEN: optionalText(
    z.string().regex(/^(live|test)_/, "not a Paddle client-side token")
  ),
  PADDLE_PRO_PRICE_ID: optionalText(z.string().startsWith("pri_")),
  PADDLE_FOUNDING_DISCOUNT_ID: optionalText(z.string().startsWith("dsc_")),
  // One-time price for 1,000 extra emails, on its own product so the founding
  // discount can't apply to it.
  PADDLE_EXTRA_EMAILS_PRICE_ID: optionalText(z.string().startsWith("pri_")),

  // ── Per-tenant token transport ────────────────────────────────────────────
  EDGE_CNAME_TARGET: z.string().optional(),
  EDGE_SHARED_SECRET: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === "") return undefined;
      if (v.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "EDGE_SHARED_SECRET must be at least 32 characters",
        });
        return z.NEVER;
      }
      return v;
    }),
  DEV_SKIP_DOMAIN_CHECKS: z
    .string()
    .default("false")
    .transform((v) => v.toLowerCase() === "true"),
  // Dev-only port appended to hostUrl ONLY when DEV_SKIP_DOMAIN_CHECKS=true.
  DEV_HOST_PORT: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === "") return undefined;
      const n = Number(v);
      if (!Number.isInteger(n) || n <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "DEV_HOST_PORT must be a positive integer",
        });
        return z.NEVER;
      }
      return n;
    }),
});

const parsed = envSchema.safeParse(process.env); //we dont use parse() here because if there is an error, it screams out loud unless we wrap a try catch block around it...safeParse() returns a plain object indicating inside whether the validation succeeded or not

if (!parsed.success) {
  console.error("Invalid environment variables:");
  parsed.error.issues.forEach((issue) => {
    console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  });
  process.exit(1); //process ll stop with a return message indicating that it failed, resulting in no zombie processes and also telling CI/CD pipelines that build is failed.
}

// Enforce MASTER_ENCRYPTION_KEY presence outside of tests, and provide a test default.
const data = parsed.data as Record<string, unknown>;
if (!data.MASTER_ENCRYPTION_KEY) {
  if (data.NODE_ENV !== "test") {
    console.error("Invalid environment variables:");
    console.error(
      "  MASTER_ENCRYPTION_KEY: MASTER_ENCRYPTION_KEY is required in non-test environments"
    );
    process.exit(1);
  }

  // For tests, provide a deterministic dummy 32-byte hex key (64 hex chars).
  data.MASTER_ENCRYPTION_KEY = "0".repeat(64);
}

// Enforce REFRESH_SUCCESSOR_ENC_KEY in non-test environments (used by unified P0-6 refresh rotation).
if (!data.REFRESH_SUCCESSOR_ENC_KEY) {
  if (data.NODE_ENV !== "test") {
    console.error("Invalid environment variables:");
    console.error(
      "  REFRESH_SUCCESSOR_ENC_KEY: required in non-test environments"
    );
    process.exit(1);
  }
  // In tests provide a deterministic 32-byte key so refresh tests work without .env.
  data.REFRESH_SUCCESSOR_ENC_KEY = "a".repeat(64);
}

if (data.NODE_ENV === "production" && !data.EDGE_CNAME_TARGET) {
  console.error("Invalid environment variables:");
  console.error("  EDGE_CNAME_TARGET: required when NODE_ENV=production");
  process.exit(1);
}

if (data.NODE_ENV === "production" && data.DEV_SKIP_DOMAIN_CHECKS === true) {
  console.error("Invalid environment variables:");
  console.error(
    "  DEV_SKIP_DOMAIN_CHECKS: must not be enabled when NODE_ENV=production"
  );
  process.exit(1);
}
data.EMAIL_TRANSPORT ??= data.NODE_ENV === "production" ? "gmail" : "console";

if (data.NODE_ENV === "production" && data.EMAIL_TRANSPORT === "console") {
  console.error("Invalid environment variables:");
  console.error(
    "  EMAIL_TRANSPORT: 'console' is not allowed when NODE_ENV=production"
  );
  process.exit(1);
}

const EMAIL_TRANSPORT_REQUIRES: Record<string, string[]> = {
  gmail: [
    "GMAIL_CLIENT_ID",
    "GMAIL_CLIENT_SECRET",
    "GMAIL_REFRESH_TOKEN",
    "GMAIL_SENDER",
  ],
  ses: ["EMAIL_FROM", "AWS_REGION"],
};

if (data.NODE_ENV !== "test") {
  const transport = data.EMAIL_TRANSPORT as string;
  const missing = (EMAIL_TRANSPORT_REQUIRES[transport] ?? []).filter(
    (k) => !data[k]
  );
  if (missing.length > 0) {
    console.error("Invalid environment variables:");
    console.error(
      `  EMAIL_TRANSPORT=${transport} requires: ${missing.join(", ")}`
    );
    process.exit(1);
  }
}

if (Boolean(data.TURNSTILE_SITE_KEY) !== Boolean(data.TURNSTILE_SECRET_KEY)) {
  console.error("Invalid environment variables:");
  console.error(
    "  TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must both be set, or neither"
  );
  process.exit(1);
}

const PADDLE_KEYS = [
  "PADDLE_API_KEY",
  "PADDLE_WEBHOOK_SECRET",
  "PADDLE_CLIENT_TOKEN",
  "PADDLE_PRO_PRICE_ID",
  "PADDLE_FOUNDING_DISCOUNT_ID",
  "PADDLE_EXTRA_EMAILS_PRICE_ID",
];
const missingPaddle = PADDLE_KEYS.filter((k) => !data[k]);
if (missingPaddle.length > 0 && missingPaddle.length < PADDLE_KEYS.length) {
  console.error("Invalid environment variables:");
  console.error(`  Paddle needs all its settings: ${missingPaddle.join(", ")}`);
  process.exit(1);
}
if (
  missingPaddle.length === 0 &&
  String(data.PADDLE_API_KEY).startsWith("pdl_sdbx_") !==
    String(data.PADDLE_CLIENT_TOKEN).startsWith("test_")
) {
  console.error("Invalid environment variables:");
  console.error(
    "  PADDLE_API_KEY and PADDLE_CLIENT_TOKEN must both be sandbox or both live"
  );
  process.exit(1);
}

/**
 * Validated environment variables parsed and normalized for the application.
 */
export const env = data as {
  DATABASE_URL: string;
  DATABASE_APP_URL: string;
  REDIS_URL: string;
  PORT: number;
  NODE_ENV: "development" | "test" | "production";
  JWT_ACCESS_EXPIRY: string;
  JWT_REFRESH_EXPIRY: string;
  MFA_OTP_EXPIRY_MINUTES: number;
  ARGON2_MEMORY_COST: number;
  ARGON2_TIME_COST: number;
  HIBP_TIMEOUT_MS: number;
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_REFRESH_TOKEN?: string;
  GMAIL_SENDER?: string;
  EMAIL_FROM?: string;
  AWS_REGION?: string;
  EMAIL_TRANSPORT: "console" | "gmail" | "ses";
  MASTER_ENCRYPTION_KEY: string;
  JWT_ISSUER: string;
  JWT_REFRESH_SECRET: string;
  COOKIE_SECRET: string;
  COOKIE_DOMAIN: string;
  AI_ENGINE_TIMEOUT_MS: number;
  AI_ENGINE_URL: string;
  API_PUBLIC_URL: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TRUSTED_PROXY_HOPS: number;
  DASHBOARD_ORIGINS: string[];
  // P0-6
  REFRESH_SUCCESSOR_ENC_KEY: string;
  REFRESH_IDLE_TTL: string;
  REFRESH_ABSOLUTE_TTL: string;
  MOBILE_REFRESH_IDLE_TTL: string;
  MOBILE_REFRESH_ABSOLUTE_TTL: string;
  REFRESH_GRACE_SECONDS: number;
  RISK_LOG_RETENTION_DAYS: number;
  BETA_ENDS_AT?: Date;
  OWNER_EMAIL?: string;
  DASHBOARD_URL: string;
  PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PADDLE_CLIENT_TOKEN?: string;
  PADDLE_PRO_PRICE_ID?: string;
  PADDLE_FOUNDING_DISCOUNT_ID?: string;
  PADDLE_EXTRA_EMAILS_PRICE_ID?: string;
  // Per-tenant token transport
  EDGE_CNAME_TARGET?: string;
  EDGE_SHARED_SECRET?: string;
  DEV_SKIP_DOMAIN_CHECKS: boolean;
  DEV_HOST_PORT?: number;
};
