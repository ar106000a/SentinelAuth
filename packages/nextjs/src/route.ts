import { NextResponse, type NextRequest } from "next/server";
import {
  callApi,
  failure,
  look,
  renew,
  tokensIn,
  visitorHeader,
  type ApiAnswer,
} from "./api";
import { ConfigError, isProduction, settings } from "./config";
import { cookieNames, dropToken, endSession, keepSession } from "./cookies";
import { readToken } from "./token";
import { visitorIp } from "./visitor-ip";

/** The paths of the SDK, and what they need besides passing them on. */
const PATHS = new Map<string, (request: NextRequest, path: string) => Reply>([
  ["GET providers", forward],
  ["GET mfa/status", withUser],
  ["POST login", signIn],
  ["POST oauth/exchange", signIn],
  ["POST mfa/verify", signIn],
  ["POST mfa/recover/finish", signIn],
  ["POST mfa/resend", forward],
  ["POST mfa/recover", forward],
  ["POST mfa/recover/confirm", forward],
  ["POST change-password", withUser],
  ["GET sessions", withUser],
  ["POST sessions/end", withUser],
  ["POST sessions/end-others", withUser],
  ["POST mfa/email-code", withUser],
  ["POST mfa/setup", withUser],
  ["POST mfa/confirm", withUser],
  ["POST mfa/enable", withUser],
  ["POST mfa/recovery-codes", withUser],
  ["POST mfa/disable", withUser],
  ["POST refresh", refresh],
  ["POST logout", signOut],
  ["POST register", signUp],
  ["POST verify-email", forward],
  ["POST forgot-password", forward],
  ["POST reset-password", forward],
]);
type Reply = Promise<NextResponse>;

const MAX_BODY = 64 * 1024; // the same as the API's

async function handle(request: NextRequest): Reply {
  const path = request.nextUrl.pathname
    .split("/api/auth/")[1]
    ?.replace(/\/$/, "");
  const answerPath = PATHS.get(`${request.method} ${path}`);
  if (!answerPath) return reply(failure(404, "NOT_FOUND", "Route not found"));

  if (request.method === "POST") {
    const refused = refusePost(request);
    if (refused) return reply(refused);
  }
  try {
    return await answerPath(request, path);
  } catch (error) {
    console.error(error);
    // Settings are named, without their values: the first test in production
    // has to show what is wrong.
    const message =
      error instanceof Error &&
      (error instanceof ConfigError || !isProduction())
        ? error.message
        : "Something went wrong. Please try again.";
    return reply(failure(500, "SERVER_ERROR", message));
  }
}
export { handle as GET, handle as POST };

function refusePost(request: NextRequest): ApiAnswer | null {
  if (!fromOwnPage(request.headers)) {
    return failure(403, "CROSS_SITE", "This request came from another site.");
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return failure(415, "JSON_ONLY", "The request must be JSON.");
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY) {
    return failure(413, "PAYLOAD_TOO_LARGE", "The request is too large");
  }
  return null;
}

/** Browsers send the cookies along whichever page asks, so look who asked. */
function fromOwnPage(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  // Safari before 16.4, and plain http.
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  const origin = headers.get("origin");
  return URL.canParse(origin ?? "") && new URL(origin!).host === host;
}

function reply({ status, body, headers }: ApiAnswer): NextResponse {
  const res = NextResponse.json(body, { status });
  res.headers.set("cache-control", "no-store");
  for (const name of ["retry-after", "x-request-id"]) {
    const value = headers.get(name);
    if (value) res.headers.set(name, value);
  }
  return res;
}

/** The answer the SDK expects from a server that keeps the refresh token. */
function withoutRefreshToken(request: NextRequest, answer: ApiAnswer) {
  if (!answer.body.data) return answer;
  const data: Record<string, unknown> = {
    ...answer.body.data,
    transport: {
      mode: "cookie",
      carrier: "cookie",
      hostUrl: request.headers.get("origin"),
      version: 0,
      migration: "none",
    },
  };
  delete data.refreshToken;
  return { ...answer, body: { ...answer.body, data } };
}

/** What the API may know about the visitor. No cookies, and not their key. */
function visitor(request: NextRequest): Record<string, string> {
  const headers = visitorHeader(visitorIp(request.headers));
  for (const name of ["user-agent", "x-request-id", "x-user-token"]) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  return headers;
}

async function pass(
  request: NextRequest,
  path: string,
  headers = visitor(request)
) {
  const method = request.method as "GET" | "POST";
  return callApi(path + request.nextUrl.search, {
    method,
    headers,
    body: method === "POST" ? await request.text() : undefined,
  });
}

async function forward(request: NextRequest, path: string): Reply {
  return reply(await pass(request, path));
}

/** The last step of every way to sign in: the tokens become cookies. */
async function signIn(request: NextRequest, path: string): Reply {
  const answer = await pass(request, path);
  const tokens = tokensIn(answer);
  if (!tokens) {
    if (answer.body.data?.accessToken) {
      throw new ConfigError(
        "SentinelAuth: the API sent no refresh token. NEXT_PUBLIC_SENTINEL_API_URL has to be the API's own address, not your custom domain."
      );
    }
    return reply(withoutRefreshToken(request, answer));
  }
  // Otherwise the page would count as signed in and the server not: a loop
  // between the sign-in page and the protected one.
  if (!(await readToken(tokens.accessToken))) {
    throw new ConfigError(
      "SentinelAuth: the new token doesn't pass the check. SENTINEL_JWKS_URL belongs to another app, or this server's clock is wrong."
    );
  }
  const res = reply(withoutRefreshToken(request, answer));
  keepSession(res.cookies, tokens);
  return res;
}

async function withUser(request: NextRequest, path: string): Reply {
  const answer = await pass(request, path);
  const res = reply(answer);
  // The SDK refreshes next. Without the cookie that asks the API, which knows
  // whether the session was ended.
  if (answer.status === 401) dropToken(res.cookies);
  return res;
}

async function refresh(request: NextRequest): Reply {
  const names = cookieNames();
  const session = request.cookies.get(names.session)?.value;
  if (!session) {
    const res = reply(failure(401, "REFRESH_TOKEN_MISSING", "Not signed in"));
    endSession(res.cookies);
    return res;
  }

  const current = await look(request.cookies.get(names.token)?.value);
  if (current.session && !current.renew) {
    return reply(renewed(request, current.session.token));
  }

  const renewal = await renew(session, visitorIp(request.headers));
  if (renewal.outcome === "renewed") {
    const res = reply(renewed(request, renewal.tokens.accessToken));
    keepSession(res.cookies, renewal.tokens);
    return res;
  }
  const { status } = renewal.answer;
  if (renewal.outcome === "ended") {
    const res = reply(renewal.answer);
    endSession(res.cookies);
    return res;
  }
  // The SDK takes 401 and 403 for the end of the session.
  return reply({
    ...renewal.answer,
    status: status === 401 || status === 403 ? 502 : status,
  });
}

const renewed = (request: NextRequest, accessToken: string) =>
  withoutRefreshToken(request, {
    status: 200,
    body: { success: true, data: { accessToken } },
    headers: new Headers(),
  });

async function signOut(request: NextRequest): Reply {
  const refreshToken = request.cookies.get(cookieNames().session)?.value;
  const answer =
    refreshToken || request.headers.has("x-user-token")
      ? await callApi("logout", {
          body: JSON.stringify({ refreshToken }),
          headers: visitor(request),
        })
      : {
          status: 200,
          body: { success: true, data: { message: "Signed out" } },
          headers: new Headers(),
        };
  const res = reply(answer);
  endSession(res.cookies);
  return res;
}

/**
 * As the page would send it itself. The API skips the bot check for an app's
 * server, and would for every script that posts here.
 */
async function signUp(request: NextRequest, path: string): Reply {
  return reply(
    await pass(request, path, {
      authorization: `Bearer ${settings().publishableKey}`,
      origin: request.headers.get("origin") ?? "",
      "user-agent": request.headers.get("user-agent") ?? "",
    })
  );
}
