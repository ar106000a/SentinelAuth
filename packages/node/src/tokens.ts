import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { SentinelAuthConfigError, SentinelAuthError } from "./errors";

/** Who is calling, as their access token says. */
export interface Session {
  user: { id: string; email: string; isVerified: boolean };
  sessionId: string;
  /** The access token itself, for calling your other backends. */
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
  errors.JWKSMultipleMatchingKeys,
];

/**
 * Checks tokens with the app's public keys, which are loaded once and again
 * when a token names a new one. The key set belongs to one app, so other apps'
 * tokens don't pass.
 */
export function createTokenReader(jwksUrl: string | undefined) {
  let keys: ReturnType<typeof createRemoteJWKSet> | undefined;
  const keySet = () => {
    if (keys) return keys;
    const url = jwksUrl?.trim();
    if (!url || !URL.canParse(url)) {
      throw new SentinelAuthConfigError(
        "SentinelAuth: SENTINEL_JWKS_URL is missing or not an address. Copy it from API keys in the dashboard, or pass jwksUrl."
      );
    }
    return (keys = createRemoteJWKSet(new URL(url)));
  };

  return async (token: string): Promise<Session | null> => {
    const verifyWith = keySet();
    try {
      const { payload } = await jwtVerify(token, verifyWith, {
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
      throw new SentinelAuthError(
        "SentinelAuth: couldn't load the keys that access tokens are checked with.",
        0,
        "NO_KEYS",
        undefined,
        { cause: error }
      );
    }
  };
}

type HeaderValue = string | string[] | undefined;
export type HeadersLike =
  | { get(name: string): string | null }
  | Record<string, HeaderValue>;

/** One header, from a Headers object or Node's plain one. */
export function header(headers: HeadersLike, name: string): string | undefined {
  if (typeof headers.get === "function") {
    return (headers.get as (name: string) => string | null)(name) ?? undefined;
  }
  const entry = Object.entries(headers as Record<string, HeaderValue>).find(
    ([key]) => key.toLowerCase() === name
  );
  return Array.isArray(entry?.[1]) ? entry[1][0] : entry?.[1];
}

export const bearerToken = (authorization: string | undefined) =>
  /^Bearer +(\S+)$/i.exec(authorization ?? "")?.[1];
