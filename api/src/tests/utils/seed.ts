import { adminDb } from "../../db/index.js";
import { tenants, users } from "../../db/schema/index.js";
import { randomUUID } from "crypto";
import {
  encryptPrivateKey,
  generateRSAKeyPair,
  generateSecretKey,
} from "../../utils/crypto.js";
import { eq, inArray } from "drizzle-orm";

export async function seedTenant(
  overrides: {
    name?: string;
    adminEmail?: string;
    isVerified?: boolean;
  } = {}
) {
  // rawSecret is the server-side key; browser-style requests (with an Origin
  // header) must use tenant.publishableKey instead.
  const { rawSecret, secretKeyHash } = generateSecretKey();
  const { publicKey, privateKey } = await generateRSAKeyPair();
  const encryptedPrivateKey = encryptPrivateKey(privateKey);

  const [tenant] = await adminDb
    .insert(tenants)
    .values({
      name: overrides.name ?? "Test Tenant",
      adminEmail: overrides.adminEmail ?? `admin-${randomUUID()}@test.com`,
      passwordHash: "test_password_hash",
      publicKey: publicKey,
      secretKeyHash,
      privateKeyEncrypted: encryptedPrivateKey,
      isVerified: overrides.isVerified ?? true,
    })
    .returning();

  return { tenant, rawSecret, publishableKey: tenant.publishableKey };
}

export async function seedUser(
  tenantId: string,
  overrides: {
    email?: string;
  } = {}
) {
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email: overrides.email ?? `user-${randomUUID()}@test.com`,
      passwordHash: "test_password_hash",
    })
    .returning();

  return user;
}

export async function cleanupTenants(emails: string[]) {
  await adminDb.delete(tenants).where(inArray(tenants.adminEmail, emails));
}

/** A tenant's publishable key (pk_…), for browser-style test requests. */
export async function publishableKeyOf(adminEmail: string): Promise<string> {
  const [t] = await adminDb
    .select({ publishableKey: tenants.publishableKey })
    .from(tenants)
    .where(eq(tenants.adminEmail, adminEmail));
  return t.publishableKey;
}

/**
 * Adds the tenant Authorization header the way a real client would: the
 * publishable key when the request comes from a browser (has an Origin
 * header), the secret key from a server.
 */
export function withTenantKey(
  headers: Record<string, string>,
  keys: { secret: string; publishable: string }
): Record<string, string> {
  const fromBrowser = Object.keys(headers).some(
    (h) => h.toLowerCase() === "origin"
  );
  return {
    ...headers,
    Authorization: `Bearer ${fromBrowser ? keys.publishable : keys.secret}`,
  };
}

/**
 * Headers that make a request come from a visitor's browser: the publishable
 * key, an Origin and the address it connects from (none: address unknown).
 * With the secret key the API doesn't take the connecting address for the
 * visitor's; see visitorIp() in lib/client-ip.ts.
 */
export async function browserHeaders(
  adminEmail: string,
  ip?: string
): Promise<Record<string, string>> {
  return {
    Authorization: `Bearer ${await publishableKeyOf(adminEmail)}`,
    Origin: "https://app.example.com",
    ...(ip === undefined ? {} : { "x-forwarded-for": ip }),
  };
}
