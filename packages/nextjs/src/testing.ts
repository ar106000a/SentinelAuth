/** Shared by the tests: a tenant's signing key, and tokens signed with it. */
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { vi } from "vitest";

export const API = "https://api.test";
export const SITE = "https://app.test";
export const JWKS_URL = `${API}/tenants/t-1/.well-known/jwks.json`;

export function stubSettings(more: Record<string, string> = {}) {
  const all = {
    NODE_ENV: "production",
    NEXT_PUBLIC_SENTINEL_API_URL: API,
    NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY: "pk_test",
    SENTINEL_SECRET_KEY: "sk_test",
    SENTINEL_JWKS_URL: JWKS_URL,
    SENTINEL_VISITOR_IP: "1",
    VERCEL: "",
    ...more,
  };
  for (const [name, value] of Object.entries(all)) vi.stubEnv(name, value);
}

export async function signingKey(kid: string) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256" };
  return {
    jwks: { keys: [jwk] },
    /** An access token as the API makes them, `secondsLeft` before it expires. */
    accessToken: (
      claims: Record<string, unknown> = {},
      secondsLeft = 900,
      issuer = "sentinelauth"
    ) => {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({
        tenantId: "t-1",
        email: "ada@example.com",
        isVerified: true,
        sessionId: "s-1",
        ...claims,
      })
        .setProtectedHeader({ alg: "RS256", kid })
        .setSubject("u-1")
        .setIssuer(issuer)
        .setIssuedAt(now + secondsLeft - 900)
        .setExpirationTime(now + secondsLeft)
        .sign(privateKey);
    },
  };
}

let count = 0;
/** A refresh token as the API makes them. Only its lifetime can be read here. */
export function refreshToken(lifetime = 7 * 24 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ tenantId: "t-1", sessionId: "s-1" })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(String(++count))
    .setIssuedAt(now)
    .setExpirationTime(now + lifetime)
    .sign(new TextEncoder().encode("0".repeat(64)));
}

export const answer = (data: unknown, status = 200, headers = {}) =>
  Response.json({ success: true, data }, { status, headers });

export const refusal = (status: number, code: string, message = code) =>
  Response.json({ success: false, error: { code, message } }, { status });
