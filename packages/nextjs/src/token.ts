// Not all of "jose": Next.js 15 warns about parts that its edge runtime lacks.
import * as errors from "jose/errors";
import { createRemoteJWKSet } from "jose/jwks/remote";
import { jwtVerify } from "jose/jwt/verify";
import { ConfigError, settings } from "./config";

export interface Session {
  user: { id: string; email: string; isVerified: boolean };
  sessionId: string;
  /** The access token, for calling your other backends. */
  token: string;
  /** When the access token expires, in ms since 1970. */
  expiresAt: number;
}

/** Everything that says something about the token. The rest is about the keys. */
const BAD_TOKEN = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JOSEAlgNotAllowed,
  errors.JWKSNoMatchingKey,
];

let known: { url: string; keys: ReturnType<typeof createRemoteJWKSet> };

/** Kept between requests: fetched every 10 minutes, or for an unknown key. */
function keySet(url: string) {
  if (known?.url !== url) {
    known = { url, keys: createRemoteJWKSet(new URL(url)) };
  }
  return known.keys;
}

/**
 * The session in an access token, or null if it isn't valid (any more). Throws
 * when the keys to check it with can't be loaded.
 *
 * The key set belongs to one app, so other apps' tokens don't pass.
 */
export async function readToken(token: string): Promise<Session | null> {
  const { jwksUrl } = settings();
  try {
    const { payload } = await jwtVerify(token, keySet(jwksUrl), {
      algorithms: ["RS256"],
      issuer: "sentinelauth",
      requiredClaims: ["sub", "exp"],
      clockTolerance: 5,
    });
    return {
      user: {
        id: payload.sub!,
        email: String(payload.email),
        isVerified: payload.isVerified === true,
      },
      sessionId: String(payload.sessionId),
      token,
      expiresAt: payload.exp! * 1000,
    };
  } catch (error) {
    if (BAD_TOKEN.some((kind) => error instanceof kind)) return null;
    throw new ConfigError(
      "SentinelAuth: couldn't load the keys from SENTINEL_JWKS_URL.",
      { cause: error }
    );
  }
}
