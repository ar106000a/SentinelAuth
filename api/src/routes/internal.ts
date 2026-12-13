/**
 * Internal routes for the edge proxy (Section 7.10).
 *
 * Mounted at /internal, outside /api: no tenantContext, no tenant CORS and
 * no browser-facing contract. Callers authenticate with X-Edge-Secret.
 *
 * GET /internal/domain-allowed?domain=<hostname>
 *   Used as the on-demand TLS `ask` URL. 200 when the domain belongs to a
 *   tenant with status verified, active or degraded; 404 otherwise.
 *
 *   `verified` is allowed because the edge must hold a certificate before the
 *   HTTPS health probe that promotes a domain to `active` can succeed.
 *   `degraded` is allowed so an active domain keeps its certificate while it
 *   recovers.
 *
 * Authentication (fails closed):
 *   - EDGE_SHARED_SECRET unset: 503 EDGE_SECRET_NOT_CONFIGURED for every
 *     request. Without a secret the edge cannot be told apart from anyone
 *     else, and Caddy treats any non-2xx as "do not issue".
 *   - X-Edge-Secret missing or wrong: 401 EDGE_SECRET_INVALID. Compared in
 *     constant time, the same way extractRequestHost checks the header.
 */
import crypto from "crypto";
import { Hono } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import { adminDb } from "../db";
import { tenants, type DomainStatus } from "../db/schema";
import { env } from "../config/env";
import { errorResponse, successResponse } from "../utils/response";

const ALLOWED_STATUSES: ReadonlySet<DomainStatus> = new Set([
  "verified",
  "active",
  "degraded",
]);

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isValidEdgeSecret(
  header: string | undefined,
  secret: string | undefined = env.EDGE_SHARED_SECRET
): boolean {
  if (!secret || !header) return false;
  return timingSafeEqualStrings(header, secret);
}

/** Lowercase, trim, drop one trailing dot (FQDN form). */
function normalizeDomainParam(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.$/, "");
}

const internal = new Hono();

internal.get("/domain-allowed", async (c) => {
  if (!env.EDGE_SHARED_SECRET) {
    return errorResponse(
      c,
      "Edge secret is not configured",
      503,
      "EDGE_SECRET_NOT_CONFIGURED"
    );
  }
  if (!isValidEdgeSecret(c.req.header("X-Edge-Secret"))) {
    return errorResponse(c, "Unauthorized", 401, "EDGE_SECRET_INVALID");
  }

  const raw = c.req.query("domain");
  const domain = raw ? normalizeDomainParam(raw) : "";
  if (!domain || domain.length > 253) {
    return errorResponse(c, "Domain not allowed", 404, "DOMAIN_NOT_ALLOWED");
  }

  const [row] = await adminDb
    .select({ domainStatus: tenants.domainStatus })
    .from(tenants)
    // Several tenants may hold a pending claim; only a DNS-proven owner counts.
    .where(
      and(
        eq(tenants.customDomain, domain),
        inArray(tenants.domainStatus, [...ALLOWED_STATUSES])
      )
    )
    .limit(1);

  if (!row || !ALLOWED_STATUSES.has(row.domainStatus)) {
    return errorResponse(c, "Domain not allowed", 404, "DOMAIN_NOT_ALLOWED");
  }

  return successResponse(c, { allowed: true, domain }, 200);
});

export default internal;
