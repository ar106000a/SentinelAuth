/**
 * The signed-in user, read from the access token's claims.
 *
 * The browser does not verify the token's signature; treat these values as
 * display data. Your backend must verify the access token (RS256, the
 * tenant's public key) before trusting any claim.
 */
export interface SentinelAuthUser {
  /** User ID (`sub` claim). */
  id: string;
  email: string;
  tenantId: string;
  isVerified: boolean;
  /** Access-token expiry in ms since epoch, or null if the token has no `exp`. */
  expiresAt: number | null;
}

function base64UrlDecode(input: string): string {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  // atob exists in every browser and in Node 16+.
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeAccessToken(
  token: string | null
): SentinelAuthUser | null {
  if (!token) return null;
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const claims = JSON.parse(base64UrlDecode(part)) as Record<string, unknown>;
    if (typeof claims.sub !== "string" || typeof claims.email !== "string")
      return null;
    return {
      id: claims.sub,
      email: claims.email,
      tenantId: typeof claims.tenantId === "string" ? claims.tenantId : "",
      isVerified: claims.isVerified === true,
      expiresAt: typeof claims.exp === "number" ? claims.exp * 1000 : null,
    };
  } catch {
    return null;
  }
}
