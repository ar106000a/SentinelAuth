/** Claims SentinelAuth puts in every access token (RS256-signed by the tenant key). */
export interface SessionUser {
  id: string;
  email: string;
  tenantId: string;
  isVerified: boolean;
  /** Access-token expiry, ms since epoch. */
  expiresAt: number | null;
}

/**
 * Reads the claims of an access token for display purposes only. The
 * signature is NOT verified here: the browser is not a trust boundary.
 * Your own backend must verify the token against the tenant's public key
 * before trusting any claim.
 */
export function decodeAccessToken(token: string): SessionUser | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(json) as {
      sub?: string;
      email?: string;
      tenantId?: string;
      isVerified?: boolean;
      exp?: number;
    };
    if (!claims.sub || !claims.email) return null;
    return {
      id: claims.sub,
      email: claims.email,
      tenantId: claims.tenantId ?? "",
      isVerified: Boolean(claims.isVerified),
      expiresAt: claims.exp ? claims.exp * 1000 : null,
    };
  } catch {
    return null;
  }
}
