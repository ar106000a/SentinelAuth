import { randomBytes } from "crypto";

/**
 * Tenant API key formats. Kept free of app imports: the database schema uses
 * generatePublishableKey as a column default.
 *
 *   pk_…  publishable key: for browser code, public by design, only accepted
 *         from the tenant's allowed origins.
 *   sk_…  secret key: for servers only, stored as a hash.
 *   other keys issued before the split (64 hex chars) count as secret keys.
 */
export const SECRET_KEY_PREFIX = "sk_";
export const PUBLISHABLE_KEY_PREFIX = "pk_";

export type ApiKeyType = "publishable" | "secret";

export function apiKeyType(key: string): ApiKeyType {
  return key.startsWith(PUBLISHABLE_KEY_PREFIX) ? "publishable" : "secret";
}

export function generatePublishableKey(): string {
  return PUBLISHABLE_KEY_PREFIX + randomBytes(24).toString("hex");
}
