import { cookies } from "next/headers";
import { cookieNames } from "./cookies";
import { readToken, type Session } from "./token";

/**
 * Who is signed in, or null. For server components, route handlers and server
 * actions. Checks the token on this server, so it is quick, and a session that
 * was ended elsewhere counts until its access token expires (15 minutes at most).
 *
 * Never renews: a server component couldn't keep the new tokens, and the API
 * takes a used one for stolen. That is sentinelProxy()'s job.
 */
export async function auth(): Promise<Session | null> {
  const token = (await cookies()).get(cookieNames().token)?.value;
  return token ? readToken(token) : null;
}
