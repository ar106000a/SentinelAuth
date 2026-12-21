import { createHash, createPublicKey, type KeyObject } from "crypto";

/** One RSA signing key as a JSON Web Key (RFC 7517), ready for a JWKS. */
export interface RsaSigningJwk {
  kty: "RSA";
  n: string;
  e: string;
  alg: "RS256";
  use: "sig";
  kid: string;
}

// Deriving the JWK is cheap but not free, and every token signature needs the
// key id, so remember the result per key. A tenant has one signing key at a
// time, so the cache only grows with the number of active tenants.
const MAX_CACHED_KEYS = 1000;
const cache = new Map<string, RsaSigningJwk>();

/**
 * The public JWK for an RSA key given as PEM (public or private). The key id
 * is the key's RFC 7638 thumbprint, so it is stable for a key and changes
 * when the signing key is rotated.
 */
export function rsaPublicJwk(pem: string): RsaSigningJwk {
  // Keyed by a hash, so a private key passed in is never kept in memory.
  const cacheKey = createHash("sha256").update(pem).digest("hex");
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  const key: KeyObject = createPublicKey(pem);
  const { n, e, kty } = key.export({ format: "jwk" });
  if (kty !== "RSA" || !n || !e) {
    throw new Error("Signing key is not an RSA key");
  }
  // RFC 7638: SHA-256 over the required members, in lexicographic order.
  const kid = createHash("sha256")
    .update(JSON.stringify({ e, kty, n }))
    .digest("base64url");
  const jwk: RsaSigningJwk = {
    kty: "RSA",
    n,
    e,
    alg: "RS256",
    use: "sig",
    kid,
  };

  if (cache.size >= MAX_CACHED_KEYS) cache.clear();
  cache.set(cacheKey, jwk);
  return jwk;
}
