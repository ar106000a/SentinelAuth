/**
 * Where the SentinelAuth API lives.
 *
 * NEXT_PUBLIC_API_URL is the URL the browser uses (inlined at build time):
 * http://localhost:3000 locally, https://api.your-domain.com when deployed.
 *
 * Server Components may need a different address for the same API, e.g.
 * http://api:3000 inside Docker. Set API_INTERNAL_URL for that; it falls
 * back to the public URL.
 */
const PUBLIC_API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000";

export const API_URL: string =
  typeof window === "undefined"
    ? process.env.API_INTERNAL_URL || PUBLIC_API_URL
    : PUBLIC_API_URL;

/**
 * The website's public address (inlined at build time), for link previews and
 * search engines, which need full addresses. The first one, if there are
 * several (SITE_DOMAINS in deploy/.env).
 */
export const SITE_URL: string = (
  process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3001"
).replace(/[\s,].*/, "");

/** The documentation (inlined at build time). next.config.ts has the default. */
export const DOCS_URL: string = process.env.NEXT_PUBLIC_DOCS_URL!;

/**
 * Where people sign in, for the website's links to it (inlined at build time).
 * Empty when it has the same address as the website.
 */
export const DASHBOARD_URL: string =
  process.env.NEXT_PUBLIC_DASHBOARD_URL ?? "";
