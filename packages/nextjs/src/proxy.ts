import { NextResponse, type NextRequest } from "next/server";
import { look, renew } from "./api";
import { cookieNames, endSession, keepSession } from "./cookies";
import type { Session } from "./token";
import { visitorIp } from "./visitor-ip";

/** Gets the request and who is signed in. Without an answer, the request goes on. */
export type ProxyHandler = (
  request: NextRequest,
  session: Session | null
) => Response | void | undefined | Promise<Response | void | undefined>;

/**
 * For proxy.ts (Next.js 16) or middleware.ts (15). Renews the session shortly
 * before the access token expires, for the browser and for the page behind it.
 * Server components can't do that: they can't set cookies.
 *
 * It keeps sessions going and is not what protects a page: call auth() there.
 */
export function sentinelProxy(handler?: ProxyHandler) {
  return async (request: NextRequest): Promise<Response> => {
    const { session, changeCookies } = await currentSession(request);
    const answer =
      (await handler?.(request, session)) ??
      NextResponse.next({ request: { headers: request.headers } });
    if (!changeCookies) return answer;

    // A copy: the headers of Response.redirect() can't be changed.
    const res = new NextResponse(answer.body, answer);
    changeCookies(res.cookies);
    // Prerendered pages may be cached for everyone, and these cookies with them.
    res.headers.set("cache-control", "private, no-store");
    return res;
  };
}

interface Current {
  session: Session | null;
  changeCookies?: (jar: NextResponse["cookies"]) => void;
}

/** Changes the request's cookies too, so that the page sees the new ones. */
async function currentSession(request: NextRequest): Promise<Current> {
  const names = cookieNames();
  const refreshToken = request.cookies.get(names.session)?.value;
  const token = request.cookies.get(names.token)?.value;
  if (!refreshToken && !token) return { session: null };

  try {
    const { session, renew: isDue } = await look(token);
    if (!refreshToken || !isDue) return { session };

    const renewal = await renew(refreshToken, visitorIp(request.headers));
    if (renewal.outcome === "failed") return { session };
    if (renewal.outcome === "ended") {
      request.cookies.delete([names.session, names.token]);
      return { session: null, changeCookies: endSession };
    }
    const { tokens } = renewal;
    request.cookies.set(names.session, tokens.refreshToken);
    request.cookies.set(names.token, tokens.accessToken);
    return {
      session: renewal.session,
      changeCookies: (jar) => keepSession(jar, tokens),
    };
  } catch (error) {
    // Public pages have to work without us.
    console.error(error);
    return { session: null };
  }
}
