/**
 * The bot check on sign-ups (Cloudflare Turnstile). SentinelAuth's own sign-up
 * uses the keys in the environment. A tenant can turn it on for its app with
 * its own Cloudflare keys; its secret key is stored encrypted and never
 * returned.
 */
import { eq } from "drizzle-orm";
import { env } from "../config/env";
import { adminDb } from "../db";
import { riskLogs, tenants } from "../db/schema";
import { redis } from "../lib/redis";
import { verifyTurnstile, type TurnstileResult } from "../lib/turnstile";
import { decryptPrivateKey, encryptPrivateKey } from "../utils/crypto";
import { ForbiddenError, NotFoundError, ValidationError } from "../utils/error";
import { getSdkVersions, type SdkSighting } from "./sdk-version.service";

export interface BotCheckSettings {
  enabled: boolean;
  siteKey: string | null;
  hasSecretKey: boolean;
  /** What the app's visitors used in the last 30 days, the latest first. */
  sdkVersions: SdkSighting[];
  /**
   * When an SDK that can't answer the check was last used, if people may still
   * have it. They can't sign up while the check is on.
   */
  oldSdkSeenAt: string | null;
}

export interface BotCheckUpdate {
  enabled?: boolean;
  /** Set your keys (with secretKey), or null to remove them. */
  siteKey?: string | null;
  secretKey?: string;
}

// Real keys start with 0x; Cloudflare's published test keys with 1x, 2x or 3x.
const KEY_PATTERN = /^[0-3]x[A-Za-z0-9_-]{10,}$/;
// Any text will do to ask Cloudflare whether it knows a secret key.
const NO_ANSWER = "no-answer";
const NOTE_SECONDS = 60 * 60;
/** How long an old page can stay open after the app was updated. */
const OLD_PAGE_MS = 24 * 60 * 60 * 1000;

const settingsColumns = {
  enabled: tenants.botCheckEnabled,
  siteKey: tenants.turnstileSiteKey,
  secret: tenants.turnstileSecretEncrypted,
};

async function loadSettings(tenantId: string) {
  const [t] = await adminDb
    .select(settingsColumns)
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!t) throw new NotFoundError("Tenant");
  return t;
}

export async function getBotCheckSettings(
  tenantId: string
): Promise<BotCheckSettings> {
  const t = await loadSettings(tenantId);
  const sdkVersions = await getSdkVersions(tenantId);
  return {
    enabled: t.enabled,
    siteKey: t.siteKey,
    hasSecretKey: t.secret !== null,
    sdkVersions,
    oldSdkSeenAt: findOldSdk(sdkVersions),
  };
}

/** Every SDK that reports its version (0.4.0 and later) can answer the check. */
function findOldSdk(latestFirst: SdkSighting[]): string | null {
  const old = latestFirst.find((s) => s.version === null);
  if (!old) return null;
  const stillInUse = latestFirst[0] === old;
  const recent = Date.now() - Date.parse(old.lastSeenAt) < OLD_PAGE_MS;
  return stillInUse || recent ? old.lastSeenAt : null;
}

export async function updateBotCheckSettings(
  tenantId: string,
  update: BotCheckUpdate
): Promise<BotCheckSettings> {
  const newSiteKey = update.siteKey?.trim();
  const newSecretKey = update.secretKey?.trim();
  if (newSiteKey !== undefined && !KEY_PATTERN.test(newSiteKey)) {
    throw new ValidationError(
      "That doesn't look like a Turnstile site key (it starts with 0x)."
    );
  }
  if (newSecretKey) await assertSecretKeyWorks(newSecretKey);

  await adminDb.transaction(async (tx) => {
    const [t] = await tx
      .select(settingsColumns)
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");
    if (!t) throw new NotFoundError("Tenant");

    const removing = update.siteKey === null;
    const siteKey = removing ? null : (newSiteKey ?? t.siteKey);
    const secret = removing
      ? null
      : newSecretKey
        ? encryptPrivateKey(newSecretKey)
        : t.secret;
    // The two keys belong together.
    if (siteKey !== t.siteKey && siteKey !== null && !newSecretKey) {
      throw new ValidationError("Enter the secret key for this site key.");
    }
    if (newSecretKey && siteKey === null) {
      throw new ValidationError("Enter the site key with the secret key.");
    }
    const enabled = !removing && (update.enabled ?? t.enabled);
    if (enabled && !(siteKey && secret)) {
      throw new ValidationError(
        "Add your Turnstile keys before turning the bot check on."
      );
    }

    await tx
      .update(tenants)
      .set({
        botCheckEnabled: enabled,
        turnstileSiteKey: siteKey,
        turnstileSecretEncrypted: secret,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId));

    const changes: Record<string, unknown> = {};
    if (enabled !== t.enabled)
      changes.bot_check_enabled = { from: t.enabled, to: enabled };
    if (siteKey !== t.siteKey)
      changes.turnstile_site_key = { from: t.siteKey, to: siteKey };
    if (newSecretKey) changes.turnstile_secret_key = "replaced";
    if (Object.keys(changes).length > 0) {
      await tx.insert(riskLogs).values({
        tenantId,
        userId: null,
        eventType: "settings_updated",
        mfaTriggered: false,
        features: changes,
      });
    }
  });
  return getBotCheckSettings(tenantId);
}

/** A wrong key would switch the check off without anyone noticing. */
async function assertSecretKeyWorks(secretKey: string): Promise<void> {
  const result = await verifyTurnstile(secretKey, NO_ANSWER);
  if (result === "secret_key_refused") {
    throw new ValidationError(
      "Cloudflare doesn't recognise this secret key. Copy it again from your Turnstile widget."
    );
  }
  if (result === "unreachable") {
    throw new ValidationError(
      "Couldn't reach Cloudflare to check the secret key. Try again in a minute."
    );
  }
}

/** The site key an app's sign-up form needs, or null when the check is off. */
export async function getAppSiteKey(tenantId: string): Promise<string | null> {
  const t = await loadSettings(tenantId);
  return t.enabled ? t.siteKey : null;
}

/** The same for SentinelAuth's own sign-up form. */
export function getOwnSiteKey(): string | null {
  return env.TURNSTILE_SITE_KEY ?? null;
}

/** Refuses a sign-up to a tenant's app that didn't pass the bot check. */
export async function assertAppBotCheck(
  tenantId: string,
  token: string | undefined,
  sdkVersion: string | null
): Promise<void> {
  const t = await loadSettings(tenantId);
  if (!t.enabled || t.secret === null) return;
  await assertPassed(decryptPrivateKey(t.secret), token, (result) =>
    result === "failed"
      ? tellOwner(tenantId, "bot_check_refused", {
          reason: token
            ? "not_passed"
            : sdkVersion
              ? "no_answer"
              : "no_answer_old_sdk",
          ...(sdkVersion && { sdk_version: sdkVersion }),
        })
      : tellOwner(tenantId, "bot_check_skipped", { reason: result })
  );
}

/** Adds an audit log entry, at most one an hour for each reason. */
async function tellOwner(
  tenantId: string,
  eventType: "bot_check_refused" | "bot_check_skipped",
  features: { reason: string; sdk_version?: string }
): Promise<void> {
  const first = await redis.set(
    `bot-check:noted:${tenantId}:${features.reason}`,
    "1",
    "EX",
    NOTE_SECONDS,
    "NX"
  );
  if (first === null) return;
  await adminDb.insert(riskLogs).values({
    tenantId,
    userId: null,
    eventType,
    mfaTriggered: false,
    features,
  });
}

/** Refuses a sign-up to SentinelAuth itself that didn't pass the bot check. */
export async function assertOwnBotCheck(
  token: string | undefined
): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) return;
  await assertPassed(env.TURNSTILE_SECRET_KEY, token);
}

/**
 * Lets the sign-up through when Cloudflare can't judge it, because nobody
 * could sign up otherwise. The limits on sign-ups still apply. With no answer
 * from the form Cloudflare is asked all the same: if it is down, the widget
 * couldn't load either.
 */
async function assertPassed(
  secretKey: string,
  token: string | undefined,
  onNotPassed?: (result: Exclude<TurnstileResult, "passed">) => Promise<void>
): Promise<void> {
  const result = await verifyTurnstile(secretKey, token || NO_ANSWER);
  if (result === "passed") return;
  await onNotPassed?.(result);
  if (result === "failed") {
    throw new ForbiddenError(
      "We couldn't confirm that you're not a bot. Please try again.",
      "BOT_CHECK_FAILED"
    );
  }
  console.warn(JSON.stringify({ signal: "bot_check_skipped", reason: result }));
}
