import { SITE_URL } from "@/lib/env";
import { LEGAL } from "@/lib/legal";
import { SITE } from "@/lib/site";

const YEAR = 365 * 24 * 60 * 60 * 1000;

// Built once per release, so a site that nobody updates any more says so.
export const dynamic = "force-static";

/** Where to report a security hole (RFC 9116). */
export function GET() {
  const expires = new Date(Date.now() + YEAR - 24 * 60 * 60 * 1000);
  const lines = [
    `Contact: ${SITE.GITHUB_URL}/security/advisories/new`,
    `Contact: mailto:${LEGAL.CONTACT_EMAIL}`,
    `Expires: ${expires.toISOString()}`,
    "Preferred-Languages: en",
    `Canonical: ${SITE_URL}/.well-known/security.txt`,
    `Policy: ${SITE.GITHUB_URL}/blob/main/SECURITY.md`,
  ];
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
