import crypto from "crypto";
import dns from "dns/promises";
import { eq, sql } from "drizzle-orm";
import { parse as parseTld } from "tldts";
import { adminDb } from "../db";
import { tenants, type DomainStatus, type TokenTransportChoice } from "../db/schema";
import { env } from "../config/env";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../utils/error";
import { effectiveMode, shouldBumpTransportVersion } from "../lib/transport";

export interface DomainCheckResult {
  name: "cname" | "txt" | "probe";
  ok: boolean;
  message: string;
}

export interface DomainInstructions {
  cname: { host: string; value: string };
  txt: { host: string; value: string };
}

export interface DomainVerifyDeps {
  resolveCname: (hostname: string) => Promise<string[]>;
  resolveTxt: (hostname: string) => Promise<string[][]>;
  fetchProbe: (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;
}

export const defaultDomainVerifyDeps: DomainVerifyDeps = {
  resolveCname: (hostname) => dns.resolveCname(hostname),
  resolveTxt: (hostname) => dns.resolveTxt(hostname),
  fetchProbe: async (url) => {
    const res = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    return {
      status: res.status,
      json: () => res.json(),
    };
  },
};

const HOSTNAME_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Validates a lowercase custom domain hostname:
 * - no scheme, port, path, query, hash, or whitespace
 * - at least 3 labels and not an apex domain (per tldts subdomain check)
 */
export function validateCustomDomain(raw: string): string {
  if (typeof raw !== "string") {
    throw new ValidationError("Domain is required", "DOMAIN_INVALID");
  }
  const domain = raw.trim();
  if (!domain || domain !== domain.toLowerCase()) {
    throw new ValidationError(
      "Domain must be a lowercase hostname with no scheme, port, or path",
      "DOMAIN_INVALID"
    );
  }
  if (
    domain.includes("://") ||
    domain.includes(":") ||
    domain.includes("/") ||
    domain.includes("?") ||
    domain.includes("#") ||
    domain.includes("*") ||
    domain.length > 253 ||
    !HOSTNAME_REGEX.test(domain)
  ) {
    throw new ValidationError(
      "Domain must be a valid hostname with no scheme, port, or path",
      "DOMAIN_INVALID"
    );
  }

  const labels = domain.split(".");
  if (labels.length < 3) {
    throw new ValidationError(
      "Domain must have at least 3 labels (e.g. auth.example.com)",
      "DOMAIN_INVALID"
    );
  }

  const parsed = parseTld(domain, { allowPrivateDomains: true });
  if (!parsed.domain || !parsed.subdomain) {
    throw new ValidationError(
      "Apex domains are not allowed; use a subdomain such as auth.example.com",
      "DOMAIN_INVALID"
    );
  }

  return domain;
}

function buildInstructions(
  domain: string | null,
  verificationToken: string | null
): DomainInstructions | null {
  if (!domain || !verificationToken) return null;
  return {
    cname: {
      host: domain,
      value: env.EDGE_CNAME_TARGET ?? "edge.sentinelauth.com",
    },
    txt: {
      host: `_sentinel-verify.${domain}`,
      value: `sentinel-verify=${verificationToken}`,
    },
  };
}

export async function getDomainState(tenantId: string) {
  const [tenant] = await adminDb
    .select({
      customDomain: tenants.customDomain,
      domainStatus: tenants.domainStatus,
      domainVerificationToken: tenants.domainVerificationToken,
      transportVersion: tenants.transportVersion,
      settings: tenants.settings,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant) {
    throw new NotFoundError("Tenant");
  }

  const tokenTransport: TokenTransportChoice =
    tenant.settings?.tokenTransport ?? "body";

  return {
    domain: tenant.customDomain,
    status: tenant.domainStatus,
    instructions: buildInstructions(
      tenant.customDomain,
      tenant.domainVerificationToken
    ),
    checks: null as DomainCheckResult[] | null,
    tokenTransport,
    effectiveMode: effectiveMode({
      customDomain: tenant.customDomain,
      domainStatus: tenant.domainStatus,
      settings: tenant.settings,
    }),
    version: tenant.transportVersion,
  };
}

export async function setCustomDomain(tenantId: string, rawDomain: string) {
  const domain = validateCustomDomain(rawDomain);

  return adminDb.transaction(async (tx) => {
    const [existingOwner] = await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.customDomain, domain))
      .limit(1);

    if (existingOwner && existingOwner.id !== tenantId) {
      throw new ConflictError(
        "This domain is already configured by another tenant",
        "DOMAIN_IN_USE"
      );
    }

    const [tenant] = await tx
      .select({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
        transportVersion: tenants.transportVersion,
        settings: tenants.settings,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");

    if (!tenant) {
      throw new NotFoundError("Tenant");
    }

    const verificationToken = crypto.randomBytes(32).toString("hex");
    const nextStatus: DomainStatus = "pending";
    const bump = shouldBumpTransportVersion(
      {
        tokenTransport: tenant.settings?.tokenTransport,
        customDomain: tenant.customDomain,
        domainStatus: tenant.domainStatus,
      },
      {
        tokenTransport: tenant.settings?.tokenTransport,
        customDomain: domain,
        domainStatus: nextStatus,
      }
    );

    const [updated] = await tx
      .update(tenants)
      .set({
        customDomain: domain,
        domainStatus: nextStatus,
        domainVerificationToken: verificationToken,
        domainVerifiedAt: null,
        domainCheckedAt: null,
        ...(bump
          ? { transportVersion: sql`${tenants.transportVersion} + 1` }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId))
      .returning({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
        domainVerificationToken: tenants.domainVerificationToken,
        transportVersion: tenants.transportVersion,
      });

    return {
      domain: updated.customDomain,
      status: updated.domainStatus,
      instructions: buildInstructions(
        updated.customDomain,
        updated.domainVerificationToken
      ),
      version: updated.transportVersion,
    };
  });
}

export async function verifyCustomDomain(
  tenantId: string,
  deps: DomainVerifyDeps = defaultDomainVerifyDeps
) {
  const [tenant] = await adminDb
    .select({
      customDomain: tenants.customDomain,
      domainStatus: tenants.domainStatus,
      domainVerificationToken: tenants.domainVerificationToken,
      domainVerifiedAt: tenants.domainVerifiedAt,
      transportVersion: tenants.transportVersion,
      settings: tenants.settings,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant) {
    throw new NotFoundError("Tenant");
  }
  if (!tenant.customDomain || !tenant.domainVerificationToken) {
    throw new ValidationError("No custom domain configured for this tenant");
  }

  const domain = tenant.customDomain;
  const now = new Date();
  let checks: DomainCheckResult[];
  let nextStatus: DomainStatus = tenant.domainStatus;

  if (env.DEV_SKIP_DOMAIN_CHECKS && env.NODE_ENV !== "production") {
    checks = [
      { name: "cname", ok: true, message: "CNAME check skipped in dev mode." },
      { name: "txt", ok: true, message: "TXT check skipped in dev mode." },
      { name: "probe", ok: true, message: "Health probe skipped in dev mode." },
    ];
    nextStatus = "active";
  } else {
    const expectedCname = (
      env.EDGE_CNAME_TARGET ?? "edge.sentinelauth.com"
    ).toLowerCase();
    const expectedTxt = `sentinel-verify=${tenant.domainVerificationToken}`;

    // 1. CNAME check
    let cnameOk = false;
    let cnameMessage: string;
    try {
      const cnames = await deps.resolveCname(domain);
      cnameOk = cnames.some(
        (c) => c.toLowerCase().replace(/\.$/, "") === expectedCname
      );
      cnameMessage = cnameOk
        ? `CNAME points to ${expectedCname}.`
        : `CNAME for ${domain} does not point to ${expectedCname}.`;
    } catch {
      cnameMessage = `No CNAME record found for ${domain}.`;
    }

    // 2. TXT check
    let txtOk = false;
    let txtMessage: string;
    try {
      const txtRecords = await deps.resolveTxt(`_sentinel-verify.${domain}`);
      txtOk = txtRecords.some((chunks) => chunks.join("") === expectedTxt);
      txtMessage = txtOk
        ? "Verification TXT record matched."
        : `TXT record at _sentinel-verify.${domain} does not match expected token.`;
    } catch {
      txtMessage = `No TXT record found at _sentinel-verify.${domain}.`;
    }

    // 3. Health probe check
    let probeOk = false;
    let probeMessage: string;
    try {
      const res = await deps.fetchProbe(`https://${domain}/health`);
      if (res.status === 200) {
        const body = (await res.json().catch(() => null)) as {
          service?: unknown;
        } | null;
        if (body && body.service === "sentinelauth") {
          probeOk = true;
          probeMessage = `TLS and health probe succeeded for https://${domain}/health.`;
        } else {
          probeMessage = `Health endpoint at https://${domain}/health did not return service: "sentinelauth".`;
        }
      } else {
        probeMessage = `Health endpoint at https://${domain}/health returned status ${res.status}.`;
      }
    } catch {
      probeMessage = `Could not reach https://${domain}/health over HTTPS.`;
    }

    checks = [
      { name: "cname", ok: cnameOk, message: cnameMessage },
      { name: "txt", ok: txtOk, message: txtMessage },
      { name: "probe", ok: probeOk, message: probeMessage },
    ];

    if (cnameOk && txtOk && probeOk) {
      nextStatus = "active";
    } else if (cnameOk && txtOk && tenant.domainStatus !== "active") {
      // Never downgrade an already active domain.
      nextStatus = "verified";
    }
  }

  return adminDb.transaction(async (tx) => {
    const [locked] = await tx
      .select({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
        domainVerifiedAt: tenants.domainVerifiedAt,
        settings: tenants.settings,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");

    if (!locked) {
      throw new NotFoundError("Tenant");
    }

    // Re-check active invariant under lock
    const finalStatus: DomainStatus =
      locked.domainStatus === "active" && nextStatus !== "active"
        ? "active"
        : nextStatus;

    const bump = shouldBumpTransportVersion(
      {
        tokenTransport: locked.settings?.tokenTransport,
        customDomain: locked.customDomain,
        domainStatus: locked.domainStatus,
      },
      {
        tokenTransport: locked.settings?.tokenTransport,
        customDomain: locked.customDomain,
        domainStatus: finalStatus,
      }
    );

    const [updated] = await tx
      .update(tenants)
      .set({
        domainStatus: finalStatus,
        domainCheckedAt: now,
        domainVerifiedAt:
          finalStatus === "verified" || finalStatus === "active"
            ? locked.domainVerifiedAt ?? now
            : locked.domainVerifiedAt,
        ...(bump
          ? { transportVersion: sql`${tenants.transportVersion} + 1` }
          : {}),
        updatedAt: now,
      })
      .where(eq(tenants.id, tenantId))
      .returning({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
        transportVersion: tenants.transportVersion,
      });

    return {
      domain: updated.customDomain,
      status: updated.domainStatus,
      checks,
      version: updated.transportVersion,
    };
  });
}

export async function deleteCustomDomain(tenantId: string) {
  return adminDb.transaction(async (tx) => {
    const [tenant] = await tx
      .select({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
        settings: tenants.settings,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");

    if (!tenant) {
      throw new NotFoundError("Tenant");
    }

    if ((tenant.settings?.tokenTransport ?? "body") === "cookie") {
      throw new ConflictError(
        "Switch token transport back to body before removing the custom domain",
        "DOMAIN_IN_USE"
      );
    }

    const bump = shouldBumpTransportVersion(
      {
        tokenTransport: tenant.settings?.tokenTransport,
        customDomain: tenant.customDomain,
        domainStatus: tenant.domainStatus,
      },
      {
        tokenTransport: tenant.settings?.tokenTransport,
        customDomain: null,
        domainStatus: "none",
      }
    );

    const [updated] = await tx
      .update(tenants)
      .set({
        customDomain: null,
        domainStatus: "none",
        domainVerificationToken: null,
        domainVerifiedAt: null,
        domainCheckedAt: null,
        ...(bump
          ? { transportVersion: sql`${tenants.transportVersion} + 1` }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId))
      .returning({ transportVersion: tenants.transportVersion });

    return {
      deleted: true,
      version: updated.transportVersion,
    };
  });
}
