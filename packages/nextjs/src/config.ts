/** A setting is missing or can't be right. The message says what to change. */
export class ConfigError extends Error {
  override name = "SentinelAuthConfigError";
}

export interface Settings {
  apiUrl: string;
  publishableKey: string;
  secretKey: string;
  jwksUrl: string;
}

/**
 * Read on every call, not when the module loads: `next build` runs without the
 * secrets.
 */
export function settings(): Settings {
  const all = {
    // Written out, because Next.js replaces these names when it builds.
    NEXT_PUBLIC_SENTINEL_API_URL: process.env.NEXT_PUBLIC_SENTINEL_API_URL,
    NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY,
    SENTINEL_SECRET_KEY: process.env.SENTINEL_SECRET_KEY,
    SENTINEL_JWKS_URL: process.env.SENTINEL_JWKS_URL,
  };
  const need = (name: keyof typeof all, prefix = "") => {
    const value = all[name]?.trim();
    if (!value) {
      throw new ConfigError(
        `SentinelAuth: ${name} is not set. Add it to .env.local and to your hosting's environment variables.`
      );
    }
    if (!value.startsWith(prefix)) {
      throw new ConfigError(
        `SentinelAuth: ${name} has to start with ${prefix}. Copy it again from API keys in the dashboard.`
      );
    }
    return value;
  };
  return {
    apiUrl: need("NEXT_PUBLIC_SENTINEL_API_URL").replace(/\/+$/, ""),
    publishableKey: need("NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY", "pk_"),
    secretKey: need("SENTINEL_SECRET_KEY", "sk_"),
    jwksUrl: need("SENTINEL_JWKS_URL"),
  };
}

export const isProduction = () => process.env.NODE_ENV === "production";
