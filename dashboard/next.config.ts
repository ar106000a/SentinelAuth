import type { NextConfig } from "next";

const DOCS_URL =
  process.env.NEXT_PUBLIC_DOCS_URL || "https://docs.sentinelauth.org";

/** Pages that were here before the documentation had a site of its own. */
const MOVED_TO_DOCS = {
  "/quickstart": "/quickstart/",
  "/webhooks": "/guides/webhooks/",
  "/risk-check": "/guides/risk-check/",
  "/edge-cases": "/guides/edge-cases/",
};

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_DOCS_URL: DOCS_URL },
  // No page uses next/image, so its public resizing endpoint stays off.
  images: { unoptimized: true },
  async redirects() {
    return [
      // People guess /signup; the page is /register.
      { source: "/signup", destination: "/register", permanent: true },
      ...Object.entries(MOVED_TO_DOCS).map(([source, path]) => ({
        source,
        destination: `${DOCS_URL}${path}`,
        permanent: true,
      })),
    ];
  },
};

export default nextConfig;
