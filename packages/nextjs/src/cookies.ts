import { decodeJwt } from "jose/jwt/decode";
import type { NextResponse } from "next/server";
import { isProduction } from "./config";
import { SIGNED_IN } from "./signed-in";

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

type Jar = NextResponse["cookies"];

/**
 * `__Host-`: browsers only take these over HTTPS from the site itself, so a
 * sub-domain can't plant a session. Safari refuses them on http://localhost,
 * hence the plain names in development.
 */
export function cookieNames() {
  const prefix = isProduction() ? "__Host-" : "";
  return {
    session: `${prefix}sentinel_session`,
    token: `${prefix}sentinel_token`,
  };
}

function write(jar: Jar, name: string, value: string, maxAge: number) {
  jar.set({
    name,
    value,
    maxAge,
    // Next.js loses a Max-Age of 0 when the proxy's answer passes through it.
    ...(maxAge === 0 && { expires: new Date(0) }),
    path: "/",
    secure: isProduction(),
    httpOnly: name !== SIGNED_IN,
    // Not strict: a link in an email would open protected pages signed out.
    sameSite: "lax",
  });
}

/** A new token's lifetime in seconds, whatever this server's clock says. */
function lifetime(jwt: string): number {
  const { exp = 0, iat = 0 } = decodeJwt(jwt);
  return Math.max(0, exp - iat);
}

export function keepSession(jar: Jar, tokens: Tokens) {
  const names = cookieNames();
  const sessionLength = lifetime(tokens.refreshToken);
  write(jar, names.session, tokens.refreshToken, sessionLength);
  write(jar, names.token, tokens.accessToken, lifetime(tokens.accessToken));
  write(jar, SIGNED_IN, "1", sessionLength);
}

export function dropToken(jar: Jar) {
  write(jar, cookieNames().token, "", 0);
}

export function endSession(jar: Jar) {
  write(jar, cookieNames().session, "", 0);
  dropToken(jar);
  write(jar, SIGNED_IN, "", 0);
}
