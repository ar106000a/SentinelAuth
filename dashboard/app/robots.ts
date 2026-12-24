import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/env";

/**
 * Keeps crawlers out of pages behind a login. `/app` without the slash would
 * also match /apple-icon.png. Pages with `robots: { index: false }` must not be
 * listed: a crawler has to open them to see that.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: ["/app$", "/app/", "/onboarding/", "/design-system"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
