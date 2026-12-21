/**
 * Dashboard settings for Sign in with Google: on/off, and optionally the
 * tenant's own Google OAuth client ("bring your own credentials"). The
 * client secret is stored encrypted and never returned.
 */
import { eq } from "drizzle-orm";
import { adminDb } from "../db";
import { riskLogs, tenants } from "../db/schema";
import { env } from "../config/env";
import { googleRedirectUri } from "../lib/google-oauth";
import { encryptPrivateKey } from "../utils/crypto";
import { NotFoundError, ValidationError } from "../utils/error";

export interface GoogleSignInSettings {
  enabled: boolean;
  /** The tenant's own client id; null when using SentinelAuth's shared one. */
  clientId: string | null;
  hasClientSecret: boolean;
  /** Whether this deployment offers a shared client to fall back on. */
  sharedClientAvailable: boolean;
  /** Register this as an authorized redirect URI in your Google client. */
  redirectUri: string;
}

export interface GoogleSignInUpdate {
  enabled?: boolean;
  /** Set your own client (with clientSecret), or null to go back to the shared one. */
  clientId?: string | null;
  clientSecret?: string;
}

const CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

function sharedClientAvailable(): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

export async function getGoogleSignInSettings(
  tenantId: string
): Promise<GoogleSignInSettings> {
  const [t] = await adminDb
    .select({
      enabled: tenants.googleEnabled,
      clientId: tenants.googleClientId,
      secret: tenants.googleClientSecretEncrypted,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!t) throw new NotFoundError("Tenant");
  return {
    enabled: t.enabled,
    clientId: t.clientId,
    hasClientSecret: Boolean(t.secret),
    sharedClientAvailable: sharedClientAvailable(),
    redirectUri: googleRedirectUri(),
  };
}

export async function updateGoogleSignInSettings(
  tenantId: string,
  update: GoogleSignInUpdate
): Promise<GoogleSignInSettings> {
  await adminDb.transaction(async (tx) => {
    const [t] = await tx
      .select({
        enabled: tenants.googleEnabled,
        clientId: tenants.googleClientId,
        secret: tenants.googleClientSecretEncrypted,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");
    if (!t) throw new NotFoundError("Tenant");

    let clientId = t.clientId;
    let secret = t.secret;
    if (update.clientId === null) {
      clientId = null;
      secret = null;
    } else if (update.clientId !== undefined) {
      const id = update.clientId.trim();
      if (!CLIENT_ID_PATTERN.test(id)) {
        throw new ValidationError(
          "That doesn't look like a Google client ID (…apps.googleusercontent.com)."
        );
      }
      const newSecret = update.clientSecret?.trim();
      if (newSecret) {
        secret = encryptPrivateKey(newSecret);
      } else if (id !== t.clientId || !t.secret) {
        throw new ValidationError(
          "Enter the client secret for this client ID."
        );
      }
      clientId = id;
    } else if (update.clientSecret?.trim()) {
      if (!clientId) {
        throw new ValidationError("Enter a client ID with the client secret.");
      }
      secret = encryptPrivateKey(update.clientSecret.trim());
    }

    const enabled = update.enabled ?? t.enabled;
    if (enabled && !(clientId && secret) && !sharedClientAvailable()) {
      throw new ValidationError(
        "Add your Google client ID and secret before turning Google sign-in on."
      );
    }

    await tx
      .update(tenants)
      .set({
        googleEnabled: enabled,
        googleClientId: clientId,
        googleClientSecretEncrypted: secret,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId));

    const changes: Record<string, unknown> = {};
    if (enabled !== t.enabled)
      changes.google_enabled = { from: t.enabled, to: enabled };
    if (clientId !== t.clientId)
      changes.google_client_id = { from: t.clientId, to: clientId };
    if (secret !== t.secret && clientId)
      changes.google_client_secret = "replaced";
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
  return getGoogleSignInSettings(tenantId);
}
