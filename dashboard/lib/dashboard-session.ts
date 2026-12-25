import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { sessionCookieHeader } from "@/lib/session-cookie";
import { API_URL } from "@/lib/env";
import type { DashboardMe } from "@/lib/api";

/**
 * Who is signed in, or null when nobody is. Throws when the API can't tell:
 * it is down, or this visitor asked too often.
 *
 * Server Components don't pass on the browser's cookies by themselves, so the
 * session cookie is sent by hand, along with the visitor's address: the API
 * limits how often one visitor may ask, so it has to know which one it is.
 *
 * React's cache() makes the layout and its page share one request. Next's own
 * fetch cache stays off: a session check must always be fresh.
 */
const currentSession = cache(async (): Promise<DashboardMe | null> => {
  const cookie = await sessionCookieHeader();
  if (!cookie) return null;

  const visitor = (await headers()).get("x-forwarded-for");
  const res = await fetch(`${API_URL}/dashboard/me`, {
    headers: {
      Cookie: cookie,
      ...(visitor && { "X-Forwarded-For": visitor }),
    },
    cache: "no-store",
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`The session check answered ${res.status}`);
  return ((await res.json()) as { data: DashboardMe }).data;
});

/** For every page under app/app/: sends visitors without a session to /login. */
export async function requireDashboardSession(): Promise<DashboardMe> {
  const session = await currentSession();
  if (!session) redirect("/login");
  return session;
}

/** For /login and /register, which someone who is signed in doesn't need. */
export async function redirectIfAuthenticated(): Promise<void> {
  // When the API can't tell, the form is still the best place to be.
  const session = await currentSession().catch((err) => {
    // Next's own signals, such as "this page can't be static", are no failures.
    unstable_rethrow(err);
    console.error("Session check failed:", err);
    return null;
  });
  if (session) redirect("/app");
}
