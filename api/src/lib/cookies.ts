import { getDomain } from "tldts";

/** More values than any real browser sends for one name; stops abuse. */
const MAX_VALUES = 5;

/**
 * Every value the request carries for one cookie name, in the order the
 * browser sent them.
 *
 * A browser sends several cookies with the same name when they were set with
 * different Domain or Path attributes, e.g. one left over from an older
 * COOKIE_DOMAIN next to the current host-only one. It sends the older one
 * first, so reading only the first match can pick a dead session.
 */
export function getCookieValues(
  cookieHeader: string | undefined,
  name: string
): string[] {
  if (!cookieHeader) return [];
  const values: string[] = [];
  for (const pair of cookieHeader.split(";")) {
    const eq = pair.indexOf("=");
    if (eq === -1 || pair.slice(0, eq).trim() !== name) continue;
    let value = pair.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"'))
      value = value.slice(1, -1);
    try {
      value = decodeURIComponent(value);
    } catch {
      continue;
    }
    if (value) values.push(value);
    if (values.length === MAX_VALUES) break;
  }
  return values;
}

/**
 * The parent domain a host-only cookie on `host` may have shadowed, e.g.
 * "example.com" for "dashboard.example.com". Null when the host is already
 * the registrable domain, an IP, or localhost.
 */
export function parentCookieDomain(host: string | undefined): string | null {
  const hostname = (host ?? "")
    .split(",")[0]
    .trim()
    .replace(/:\d+$/, "")
    .toLowerCase();
  const registrable = getDomain(hostname, { allowPrivateDomains: true });
  return registrable && registrable !== hostname ? registrable : null;
}
