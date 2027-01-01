import { Context, Next } from "hono";
import { adminDb } from "../db";
import { tenants } from "../db/schema";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { sha256 } from "../utils/crypto";
import { AuthenticationError, ForbiddenError } from "../utils/error";
import { apiKeyType } from "../lib/api-keys";
import {
  APP_ID_HEADER,
  APP_ID_PATTERN,
  isRegisteredApp,
} from "../lib/mobile-apps";
import { assertAppIsOn } from "../services/account-status";
import { letPageReadAnswer } from "./tenant-origin";

/**
 * Authenticates the tenant from `Authorization: Bearer <key>`.
 *
 * Two key types (lib/api-keys.ts):
 *   - publishable (pk_…): for browser code. Must arrive with an Origin
 *     header; tenantOriginGuard then checks it against allowedOrigins. A
 *     mobile app has no Origin and sends its id (lib/mobile-apps.ts).
 *   - secret (sk_…, or a key issued before the split): for servers. Refused
 *     when the request comes from a browser (has an Origin header), except
 *     during a tenant's legacy window (legacyKeysUntil), when it is accepted
 *     with a warning header so apps can switch to the publishable key.
 *
 * After a key roll, the previous key keeps working until its expiry.
 */
export async function tenantContext(c: Context, next: Next) {
  letPageReadAnswer(c);
  const authHeader = c.req.header("Authorization");

  if (!authHeader || !authHeader?.startsWith("Bearer ")) {
    throw new AuthenticationError("Missing or invalid Authorization header");
  }

  const key = authHeader.slice(7);
  if (!key || key.length === 0) {
    throw new AuthenticationError("API key cannot be empty");
  }

  const keyType = apiKeyType(key);
  const now = new Date();
  const match =
    keyType === "publishable"
      ? or(
          eq(tenants.publishableKey, key),
          and(
            eq(tenants.previousPublishableKey, key),
            gt(tenants.previousPublishableKeyExpiresAt, now)
          )
        )
      : or(
          eq(tenants.secretKeyHash, sha256(key)),
          and(
            eq(tenants.previousSecretKeyHash, sha256(key)),
            gt(tenants.previousSecretKeyExpiresAt, now)
          )
        );

  const [tenant] = await adminDb
    .select({
      id: tenants.id,
      name: tenants.name,
      isVerified: tenants.isVerified,
      settings: tenants.settings,
      customDomain: tenants.customDomain,
      domainStatus: tenants.domainStatus,
      transportVersion: tenants.transportVersion,
      legacyKeysUntil: tenants.legacyKeysUntil,
      suspendedAt: tenants.suspendedAt,
      closedAt: tenants.closedAt,
    })
    .from(tenants)
    .where(match)
    .limit(1);

  if (!tenant) {
    throw new AuthenticationError(
      keyType === "publishable"
        ? "This publishable key doesn't work. Copy it again from API keys in the SentinelAuth dashboard."
        : "Invalid API key"
    );
  }
  if (!tenant.isVerified) {
    throw new ForbiddenError(
      "Tenant email not verified. Complete email verification before making API calls."
    );
  }

  assertAppIsOn(tenant);

  const fromBrowser = Boolean(c.req.header("Origin"));
  const legacyUntil = tenant.legacyKeysUntil;
  const inLegacyWindow = legacyUntil !== null && legacyUntil > now;
  const isMobileApp = keyType === "publishable" && !fromBrowser;
  if (isMobileApp) {
    assertRegisteredApp(tenant.settings, c.req.header(APP_ID_HEADER));
  }
  if (keyType === "secret" && fromBrowser) {
    if (!inLegacyWindow) {
      throw new ForbiddenError(
        "Secret keys must not be used in browser code. Use your publishable key (pk_…) instead.",
        "SECRET_KEY_IN_BROWSER"
      );
    }
    c.header(
      "X-SentinelAuth-Warning",
      `Secret key used from a browser. Switch to your publishable key before ${legacyUntil.toISOString()}.`
    );
    await recordLegacyBrowserUse(tenant.id);
  }

  c.set("tenantId", tenant.id);
  c.set("tenantName", tenant.name);
  c.set("tenantSettings", tenant.settings);
  c.set("apiKeyType", keyType);
  c.set("isMobileApp", isMobileApp);
  // In the legacy window the secret key may still be in the app's public
  // JavaScript, so it doesn't prove that the caller is the tenant's server.
  c.set(
    "isTenantServer",
    keyType === "secret" && !fromBrowser && !inLegacyWindow
  );
  c.set("tenantTransportMeta", {
    customDomain: tenant.customDomain,
    domainStatus: tenant.domainStatus,
    transportVersion: tenant.transportVersion,
    settings: tenant.settings,
  });

  await next();
}

function assertRegisteredApp(
  settings: { mobileApps?: string[] } | null,
  appId: string | undefined
): void {
  if (!appId) {
    throw new ForbiddenError(
      "Publishable keys only work from your website or a registered mobile app. On a server, use your secret key.",
      "PUBLISHABLE_KEY_SERVER_USE"
    );
  }
  if (!isRegisteredApp(settings, appId)) {
    const which = APP_ID_PATTERN.test(appId) ? ` (${appId.slice(0, 155)})` : "";
    throw new ForbiddenError(
      `This mobile app isn't registered${which}. Add its bundle id or package name in the SentinelAuth dashboard, under Settings → Mobile apps.`,
      "APP_NOT_ALLOWED"
    );
  }
}

/** Marks that a secret key came from a browser; writes at most hourly. */
async function recordLegacyBrowserUse(tenantId: string): Promise<void> {
  await adminDb
    .update(tenants)
    .set({ legacyBrowserUseAt: sql`NOW()` })
    .where(
      and(
        eq(tenants.id, tenantId),
        or(
          isNull(tenants.legacyBrowserUseAt),
          lt(tenants.legacyBrowserUseAt, sql`NOW() - INTERVAL '1 hour'`)
        )
      )
    );
}
