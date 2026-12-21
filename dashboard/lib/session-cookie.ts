import "server-only";
import { headers } from "next/headers";

/**
 * The browser's `dashboard_session` cookie(s), as a Cookie header to forward
 * to the API, or null when there are none.
 *
 * Read from the raw header rather than `cookies()`, which keeps one value per
 * name: a browser can hold two (a stale one on the parent domain next to the
 * current host-only one), and the API picks whichever is still valid.
 */
export async function sessionCookieHeader(): Promise<string | null> {
  const raw = (await headers()).get("cookie") ?? "";
  const pairs = raw
    .split(";")
    .map((pair) => pair.trim())
    .filter(
      (pair) => pair.startsWith("dashboard_session=") && pair.length > 18
    );
  return pairs.length > 0 ? pairs.join("; ") : null;
}
