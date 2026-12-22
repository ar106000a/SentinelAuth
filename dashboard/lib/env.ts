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
 * This site's own public address (inlined at build time). Link previews need
 * it, because they must give the full address of their image.
 */
export const SITE_URL: string =
  process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3001";
