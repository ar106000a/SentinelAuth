import { createRemoteJWKSet, jwtVerify } from "jose";

const jwks = createRemoteJWKSet(new URL(process.env.SENTINEL_JWKS_URL));

// Returns the token's claims, or throws. `sub` is the user's ID.
export async function readToken(token) {
  const { payload } = await jwtVerify(token, jwks, {
    issuer: "sentinelauth",
    algorithms: ["RS256"],
  });
  return payload;
}
