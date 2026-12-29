import { settings } from "./config";
import type { Tokens } from "./cookies";
import { readToken, type Session } from "./token";

export interface ApiAnswer {
  status: number;
  body: {
    success: boolean;
    data?: Record<string, unknown>;
    error?: { code: string; message: string };
  };
  headers: Headers;
}

export const failure = (
  status: number,
  code: string,
  message: string
): ApiAnswer => ({
  status,
  body: { success: false, error: { code, message } },
  headers: new Headers(),
});

interface ApiCall {
  method?: "GET" | "POST";
  /** JSON text. */
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

/** Calls the SentinelAuth API as the app's server. Never throws. */
export async function callApi(path: string, call: ApiCall): Promise<ApiAnswer> {
  const { apiUrl, secretKey } = settings();
  try {
    const res = await fetch(`${apiUrl}/api/auth/${path}`, {
      method: call.method ?? "POST",
      body: call.body,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${secretKey}`,
        ...call.headers,
      },
      cache: "no-store",
      // The SDK in the page gives up after 30 seconds.
      signal: AbortSignal.timeout(call.timeoutMs ?? 25_000),
    });
    return { status: res.status, body: await res.json(), headers: res.headers };
  } catch (error) {
    console.error(`SentinelAuth: no usable answer to ${path}.`, error);
    return failure(
      502,
      "API_UNREACHABLE",
      "Couldn't reach the sign-in server. Please try again."
    );
  }
}

/** The header that tells the API who the visitor is. */
export const visitorHeader = (ip: string | null): Record<string, string> =>
  ip ? { "x-sentinelauth-client-ip": ip } : {};

export type Renewal =
  | { outcome: "renewed"; tokens: Tokens; session: Session | null }
  /** The API ended the session or doesn't know it. */
  | { outcome: "ended"; answer: ApiAnswer }
  /** No answer about the session: it may well be fine. */
  | { outcome: "failed"; answer: ApiAnswer };

const renewals = new Map<string, Promise<Renewal>>();

/**
 * Exchanges a refresh token for new tokens. The API takes each one only once,
 * apart from 10 seconds of grace, so requests at the same time share a call.
 */
export function renew(token: string, ip: string | null): Promise<Renewal> {
  let renewal = renewals.get(token);
  if (!renewal) {
    renewal = exchange(token, ip).finally(() => renewals.delete(token));
    renewals.set(token, renewal);
  }
  return renewal;
}

async function exchange(token: string, ip: string | null): Promise<Renewal> {
  const answer = await callApi("refresh", {
    body: JSON.stringify({ refreshToken: token }),
    headers: visitorHeader(ip),
    timeoutMs: 8000,
  });
  const tokens = tokensIn(answer);
  if (tokens) {
    return { outcome: "renewed", tokens, session: await sessionIn(tokens) };
  }
  // Other 401s are about the secret key, and no reason to sign anyone out.
  const ended = answer.body.error?.code?.startsWith("REFRESH_TOKEN_") ?? false;
  return { outcome: ended ? "ended" : "failed", answer };
}

export function tokensIn({ body }: ApiAnswer): Tokens | null {
  const { accessToken, refreshToken } = body.data ?? {};
  return typeof accessToken === "string" && typeof refreshToken === "string"
    ? { accessToken, refreshToken }
    : null;
}

async function sessionIn(tokens: Tokens): Promise<Session | null> {
  try {
    return await readToken(tokens.accessToken);
  } catch (error) {
    console.error(error);
    return null;
  }
}

/** Renewed when it has less than this left. The SDK asks at 30 seconds. */
const RENEW_BELOW_MS = 60_000;

/** What the access token in the cookie is worth. */
export async function look(
  token: string | undefined
): Promise<{ session: Session | null; renew: boolean }> {
  const session = token ? await readToken(token) : null;
  return {
    session,
    renew: !session || session.expiresAt - Date.now() < RENEW_BELOW_MS,
  };
}
