/**
 * Tenant API key management (publishable/secret split).
 *
 * Three separate actions, so fixing one key never forces the others:
 *   - roll the secret key: new sk_…, the old one works for KEY_ROLL_GRACE_MS;
 *   - roll the publishable key: new pk_…, same overlap;
 *   - rotate the signing key: new RSA key pair for access tokens. Tokens
 *     signed with the old key can no longer be verified, so every session is
 *     revoked and users sign in again.
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { adminDb } from "../db/index";
import { riskLogs, sessions, tenants } from "../db/schema";
import { NotFoundError } from "../utils/error";
import {
  encryptPrivateKey,
  generateRSAKeyPair,
  generateSecretKey,
} from "../utils/crypto";
import { generatePublishableKey } from "../lib/api-keys";
import { rsaPublicJwk, type RsaSigningJwk } from "../lib/jwk";
import { env } from "../config/env";
import { isUuid } from "../utils/sql";

/** Where a tenant's public signing keys are published (JWKS, RFC 7517). */
export function jwksUrl(tenantId: string): string {
  return `${env.API_PUBLIC_URL}/tenants/${tenantId}/.well-known/jwks.json`;
}

/**
 * The tenant's JSON Web Key Set: the public half of its current signing key.
 * Only verified tenants have one; unknown or unverified tenants get a 404, so
 * the endpoint can't be used to tell the two apart.
 */
export async function getTenantJwks(
  tenantId: string
): Promise<{ keys: RsaSigningJwk[] }> {
  if (!isUuid(tenantId)) throw new NotFoundError("Tenant");
  const [t] = await adminDb
    .select({ publicKey: tenants.publicKey, isVerified: tenants.isVerified })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!t || !t.isVerified) throw new NotFoundError("Tenant");
  return { keys: [rsaPublicJwk(t.publicKey)] };
}

/** How long a rolled key keeps working, so apps can switch without downtime. */
export const KEY_ROLL_GRACE_MS = 24 * 60 * 60 * 1000;

export interface TenantKeysOutput {
  publishableKey: string;
  /** RSA public key (PEM) for verifying access tokens. Public by design. */
  publicKey: string;
  /** The same key as a JWKS URL, for JWT libraries that fetch keys. */
  jwksUrl: string;
  previousPublishableKeyExpiresAt: string | null;
  previousSecretKeyExpiresAt: string | null;
  /** Until when a secret key is still accepted from browsers; null if never. */
  legacyKeysUntil: string | null;
  /** Last time a secret key arrived from a browser, if ever. */
  legacyBrowserUseAt: string | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const active = (d: Date | null) => (d && d > new Date() ? d : null);

export async function getTenantKeys(
  tenantId: string
): Promise<TenantKeysOutput> {
  const [t] = await adminDb
    .select({
      publishableKey: tenants.publishableKey,
      publicKey: tenants.publicKey,
      previousPublishableKeyExpiresAt: tenants.previousPublishableKeyExpiresAt,
      previousSecretKeyExpiresAt: tenants.previousSecretKeyExpiresAt,
      legacyKeysUntil: tenants.legacyKeysUntil,
      legacyBrowserUseAt: tenants.legacyBrowserUseAt,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!t) throw new NotFoundError("Tenant");

  return {
    publishableKey: t.publishableKey,
    publicKey: t.publicKey,
    jwksUrl: jwksUrl(tenantId),
    previousPublishableKeyExpiresAt: iso(
      active(t.previousPublishableKeyExpiresAt)
    ),
    previousSecretKeyExpiresAt: iso(active(t.previousSecretKeyExpiresAt)),
    legacyKeysUntil: iso(active(t.legacyKeysUntil)),
    legacyBrowserUseAt: iso(t.legacyBrowserUseAt),
  };
}

async function audit(tenantId: string, eventType: string, ip?: string) {
  await adminDb.insert(riskLogs).values({
    tenantId,
    userId: null,
    eventType,
    riskScore: null,
    mfaTriggered: false,
    ipAddress: ip ?? null,
  });
}

export interface SecretKeyRollOutput {
  secretKey: string;
  previousKeyExpiresAt: string;
}

export async function rollSecretKey(
  tenantId: string,
  ipAddress?: string
): Promise<SecretKeyRollOutput> {
  const { rawSecret, secretKeyHash } = generateSecretKey();
  const expiresAt = new Date(Date.now() + KEY_ROLL_GRACE_MS);

  const [row] = await adminDb
    .update(tenants)
    .set({
      previousSecretKeyHash: sql`${tenants.secretKeyHash}`,
      previousSecretKeyExpiresAt: expiresAt,
      secretKeyHash,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenantId))
    .returning({ id: tenants.id });
  if (!row) throw new NotFoundError("Tenant");

  await audit(tenantId, "secret_key_rolled", ipAddress);
  return {
    secretKey: rawSecret,
    previousKeyExpiresAt: expiresAt.toISOString(),
  };
}

/** Ends the overlap of a roll early, for an old secret key that leaked. */
export async function revokePreviousSecretKey(
  tenantId: string,
  ipAddress?: string
): Promise<void> {
  const [row] = await adminDb
    .update(tenants)
    .set({
      previousSecretKeyHash: null,
      previousSecretKeyExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(eq(tenants.id, tenantId), isNotNull(tenants.previousSecretKeyHash))
    )
    .returning({ id: tenants.id });
  if (row) await audit(tenantId, "previous_secret_key_revoked", ipAddress);
}

export interface PublishableKeyRollOutput {
  publishableKey: string;
  previousKeyExpiresAt: string;
}

export async function rollPublishableKey(
  tenantId: string,
  ipAddress?: string
): Promise<PublishableKeyRollOutput> {
  const publishableKey = generatePublishableKey();
  const expiresAt = new Date(Date.now() + KEY_ROLL_GRACE_MS);

  const [row] = await adminDb
    .update(tenants)
    .set({
      previousPublishableKey: sql`${tenants.publishableKey}`,
      previousPublishableKeyExpiresAt: expiresAt,
      publishableKey,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenantId))
    .returning({ id: tenants.id });
  if (!row) throw new NotFoundError("Tenant");

  await audit(tenantId, "publishable_key_rolled", ipAddress);
  return { publishableKey, previousKeyExpiresAt: expiresAt.toISOString() };
}

export interface SigningKeyRotationOutput {
  publicKey: string;
  revokedSessions: number;
}

export async function rotateSigningKey(
  tenantId: string,
  ipAddress?: string
): Promise<SigningKeyRotationOutput> {
  const { publicKey, privateKey } = await generateRSAKeyPair();

  const [row] = await adminDb
    .update(tenants)
    .set({
      publicKey,
      privateKeyEncrypted: encryptPrivateKey(privateKey),
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenantId))
    .returning({ id: tenants.id });
  if (!row) throw new NotFoundError("Tenant");

  // Access tokens signed with the old key no longer verify, and refresh
  // tokens would mint tokens apps can't check: sign everyone out.
  const revoked = await adminDb
    .update(sessions)
    .set({ isRevoked: true })
    .where(eq(sessions.tenantId, tenantId))
    .returning({ id: sessions.id });

  await audit(tenantId, "signing_key_rotated", ipAddress);
  return { publicKey, revokedSessions: revoked.length };
}
