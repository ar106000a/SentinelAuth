import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/env";

/**
 * The website's public pages, each with a canonical address of its own. A new
 * one also needs a place in the `@website` list in deploy/Caddyfile. No dates or
 * priorities: Google ignores priorities, and dates that aren't exact.
 */
const PAGES = [
  "/",
  "/quickstart",
  "/risk-check",
  "/webhooks",
  "/edge-cases",
  "/pricing",
  "/about",
  "/contact",
  "/privacy",
  "/terms",
  "/refunds",
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((path) => ({ url: new URL(path, SITE_URL).href }));
}
