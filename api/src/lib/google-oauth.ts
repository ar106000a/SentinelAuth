import { google } from "googleapis";
import { env } from "../config/env";

/** Where Google sends users back. Register this exact URL in every Google client. */
export const GOOGLE_CALLBACK_PATH = "/oauth/google/callback";

export function googleRedirectUri(): string {
  return `${env.API_PUBLIC_URL}${GOOGLE_CALLBACK_PATH}`;
}

export interface GoogleCredentials {
  clientId: string;
  clientSecret: string;
}

export interface GoogleProfile {
  /** Google's stable account id ("sub"). Never changes, unlike the email. */
  subject: string;
  email: string;
  emailVerified: boolean;
  /** Google Workspace domain ("hd"); absent for consumer accounts. */
  hostedDomain: string | null;
}

/**
 * The URL that starts Google's sign-in. Asks only for the basic scopes, with
 * PKCE (S256) and a nonce bound into the ID token.
 */
export function buildGoogleAuthUrl(args: {
  clientId: string;
  state: string;
  codeChallenge: string;
  nonce: string;
}): string {
  const params = new URLSearchParams({
    client_id: args.clientId,
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state: args.state,
    nonce: args.nonce,
    code_challenge: args.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/**
 * Exchanges Google's code for an ID token and verifies it: Google's
 * signature (keys fetched and cached by google-auth-library), issuer,
 * audience (our client id), expiry, then the nonce from our own state.
 * Throws on any failure.
 */
export async function exchangeGoogleCode(args: {
  credentials: GoogleCredentials;
  code: string;
  codeVerifier: string;
  nonce: string;
}): Promise<GoogleProfile> {
  const client = new google.auth.OAuth2(
    args.credentials.clientId,
    args.credentials.clientSecret,
    googleRedirectUri()
  );
  const { tokens } = await client.getToken({
    code: args.code,
    codeVerifier: args.codeVerifier,
  });
  if (!tokens.id_token) {
    throw new Error("Google returned no ID token");
  }
  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: args.credentials.clientId,
  });
  const payload = ticket.getPayload();
  if (!payload?.sub || !payload.email) {
    throw new Error("Google ID token has no subject or email");
  }
  if (payload.nonce !== args.nonce) {
    throw new Error("Google ID token nonce mismatch");
  }
  return {
    subject: payload.sub,
    email: payload.email.toLowerCase(),
    emailVerified: payload.email_verified === true,
    hostedDomain: payload.hd ?? null,
  };
}
