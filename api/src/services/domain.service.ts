import crypto from "crypto";
import dns from "dns/promises";
import dnsCallback from "dns";
import https from "https";
import net from "net";
import { and, eq, inArray, sql } from "drizzle-orm";
import { parse as parseTld } from "tldts";
import { adminDb } from "../db";
import {
  tenants,
  type DomainStatus,
  type TokenTransportChoice,
} from "../db/schema";
import { env } from "../config/env";
import { ConflictError, NotFoundError, ValidationError } from "../utils/error";
import { effectiveMode, shouldBumpTransportVersion } from "../lib/transport";
import { requirePro } from "./billing.service";

export interface DomainCheckResult {
  name: "cname" | "txt" | "probe";
  ok: boolean;
  message: string;
}

export interface DomainInstructions {
  cname: { host: string; value: string };
  txt: { host: string; value: string };
}

/** Statuses that mean a tenant proved control of its domain through DNS. */
const OWNED_DOMAIN_STATUSES: DomainStatus[] = [
  "verified",
  "active",
  "degraded",
];

const MAX_PROBE_BYTES = 4096;
const PROBE_TIMEOUT_MS = 5000;

export class ProbeBlockedAddressError extends Error {
  readonly code = "PROBE_BLOCKED_ADDRESS";

  constructor(hostname: string) {
    super(`Domain ${hostname} resolved to a private or disallowed IP address`);
    this.name = "ProbeBlockedAddressError";
  }
}

const PROBE_BLOCK_LIST = new net.BlockList();
PROBE_BLOCK_LIST.addSubnet("127.0.0.0", 8, "ipv4");
PROBE_BLOCK_LIST.addSubnet("10.0.0.0", 8, "ipv4");
PROBE_BLOCK_LIST.addSubnet("172.16.0.0", 12, "ipv4");
PROBE_BLOCK_LIST.addSubnet("192.168.0.0", 16, "ipv4");
PROBE_BLOCK_LIST.addSubnet("169.254.0.0", 16, "ipv4");
PROBE_BLOCK_LIST.addSubnet("0.0.0.0", 8, "ipv4");
PROBE_BLOCK_LIST.addSubnet("100.64.0.0", 10, "ipv4");
PROBE_BLOCK_LIST.addSubnet("198.18.0.0", 15, "ipv4");
PROBE_BLOCK_LIST.addAddress("::1", "ipv6");
PROBE_BLOCK_LIST.addAddress("::", "ipv6");
PROBE_BLOCK_LIST.addSubnet("fe80::", 10, "ipv6");
PROBE_BLOCK_LIST.addSubnet("fc00::", 7, "ipv6");

export function isDisallowedProbeAddress(
  address: string,
  family?: number | string
): boolean {
  const detected = net.isIP(address);
  const type: "ipv4" | "ipv6" =
    family === 6 || family === "ipv6" || detected === 6 ? "ipv6" : "ipv4";
  if (PROBE_BLOCK_LIST.check(address, type)) return true;
  if (type !== "ipv6") return false;

  const mappedIpv4 = extractMappedIpv4(address);
  if (mappedIpv4 && PROBE_BLOCK_LIST.check(mappedIpv4, "ipv4")) {
    return true;
  }
  return false;
}

function extractMappedIpv4(address: string): string | null {
  if (!net.isIPv6(address)) return null;

  const halves = address.toLowerCase().split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] => {
    if (!part) return [];
    const groups = part.split(":");
    const last = groups.at(-1);
    if (last && last.includes(".")) {
      if (!net.isIPv4(last)) return [];
      const octets = last.split(".").map(Number);
      groups.splice(
        -1,
        1,
        ((octets[0] << 8) | octets[1]).toString(16),
        ((octets[2] << 8) | octets[3]).toString(16)
      );
    }
    return groups.map((group) => Number.parseInt(group, 16));
  };

  const left = parseGroups(halves[0]);
  const right = parseGroups(halves[1] ?? "");
  const missingGroups = 8 - left.length - right.length;
  if (missingGroups < 0 || (halves.length === 1 && missingGroups !== 0)) {
    return null;
  }
  const groups = [
    ...left,
    ...Array.from({ length: missingGroups }, () => 0),
    ...right,
  ];

  if (
    groups.length !== 8 ||
    groups.slice(0, 5).some((group) => group !== 0) ||
    groups[5] !== 0xffff
  ) {
    return null;
  }

  return [
    groups[6] >> 8,
    groups[6] & 0xff,
    groups[7] >> 8,
    groups[7] & 0xff,
  ].join(".");
}

export function safeProbeLookup(
  hostname: string,
  options: dnsCallback.LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | dnsCallback.LookupAddress[],
    family?: number
  ) => void
): void {
  dnsCallback.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return callback(err, [], 0);
    if (!addrs || (Array.isArray(addrs) && addrs.length === 0)) {
      return callback(new Error(`No DNS records found for ${hostname}`), [], 0);
    }
    const list = Array.isArray(addrs) ? addrs : [addrs];
    if (list.some((a) => isDisallowedProbeAddress(a.address, a.family))) {
      return callback(new ProbeBlockedAddressError(hostname), [], 0);
    }
    if (options.all) {
      return callback(null, list);
    }
    return callback(null, list[0].address, list[0].family);
  });
}

export function executeSecureProbe(
  urlStr: string,
  customLookup: typeof safeProbeLookup = safeProbeLookup
): Promise<{ status: number; json: () => Promise<unknown> }> {
  return new Promise((resolve, reject) => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(urlStr);
    } catch (e) {
      return reject(e);
    }

    const req = https.request(
      parsedUrl,
      {
        method: "GET",
        lookup: customLookup,
        timeout: PROBE_TIMEOUT_MS,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        agent: false,
        headers: {
          Host: parsedUrl.host,
          Accept: "application/json",
          "User-Agent": "SentinelAuth-Probe/1.0",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        let total = 0;
        const chunks: Buffer[] = [];
        let exceeded = false;

        res.on("data", (chunk: Buffer) => {
          if (exceeded) return;
          total += chunk.length;
          if (total > MAX_PROBE_BYTES) {
            exceeded = true;
            req.destroy(
              new Error("Probe response exceeded maximum allowed size")
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on("end", () => {
          if (exceeded) return;
          const bodyBuf = Buffer.concat(chunks);
          resolve({
            status,
            json: async () => {
              const text = bodyBuf.toString("utf8");
              return JSON.parse(text);
            },
          });
        });

        res.on("error", (err) => {
          reject(err);
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Probe request timed out"));
    });

    req.on("error", (err) => {
      reject(err);
    });

    req.end();
  });
}

export interface DomainVerifyDeps {
  resolveCname: (hostname: string) => Promise<string[]>;
  resolveTxt: (hostname: string) => Promise<string[][]>;
  lookup: (
    hostname: string
  ) => Promise<Array<{ address: string; family: number }>>;
  fetchProbe: (
    url: string
  ) => Promise<{ status: number; json: () => Promise<unknown> }>;
}

export const defaultDomainVerifyDeps: DomainVerifyDeps = {
  resolveCname: (hostname) => dns.resolveCname(hostname),
  resolveTxt: (hostname) => dns.resolveTxt(hostname),
  lookup: (hostname) => dns.lookup(hostname, { all: true }),
  fetchProbe: (url) => executeSecureProbe(url),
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
    // Only a tenant that proved ownership through DNS blocks others. A
    // pending claim does not, so a domain can't be squatted by claiming it
    // first: whoever publishes the TXT record wins at verification.
    const [existingOwner] = await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(
        and(
          eq(tenants.customDomain, domain),
          inArray(tenants.domainStatus, OWNED_DOMAIN_STATUSES)
        )
      )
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
        domainVerificationToken: tenants.domainVerificationToken,
        transportVersion: tenants.transportVersion,
        settings: tenants.settings,
        plan: tenants.plan,
        limitsStartAt: tenants.limitsStartAt,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");

    if (!tenant) {
      throw new NotFoundError("Tenant");
    }

    // Re-posting the exact same hostname is idempotent: return current state without resetting.
    if (tenant.customDomain === domain) {
      return {
        domain: tenant.customDomain,
        status: tenant.domainStatus,
        instructions: buildInstructions(
          tenant.customDomain,
          tenant.domainVerificationToken
        ),
        version: tenant.transportVersion,
      };
    }

    requirePro(tenant, "A custom auth domain");

    // Changing to a different domain while choice is cookie would break active cookie users.
    if ((tenant.settings?.tokenTransport ?? "body") === "cookie") {
      throw new ConflictError(
        "Switch token transport back to body before changing the custom domain",
        "DOMAIN_IN_USE"
      );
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

    let updated: {
      customDomain: string | null;
      domainStatus: DomainStatus;
      domainVerificationToken: string | null;
      transportVersion: number;
    };
    try {
      [updated] = await tx
        .update(tenants)
        .set({
          customDomain: domain,
          domainStatus: nextStatus,
          domainVerificationToken: verificationToken,
          domainVerifiedAt: null,
          domainCheckedAt: null,
          domainCheckFailures: 0,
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
    } catch (err: unknown) {
      const pgCode =
        (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === "23505") {
        throw new ConflictError(
          "This domain is already configured by another tenant",
          "DOMAIN_IN_USE"
        );
      }
      throw err;
    }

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

export interface DomainCheckOutcome {
  checks: DomainCheckResult[];
  cnameOk: boolean;
  txtOk: boolean;
  probeOk: boolean;
}

/**
 * Runs the three Section 7.8 checks (CNAME, TXT, HTTPS health probe) for a
 * domain. Shared by the dashboard verify endpoint and the background
 * re-verification job so both use the same hardened probe
 * (`executeSecureProbe` with the connect-time `safeProbeLookup`).
 * Performs no database writes.
 */
export async function runDomainChecks(
  domain: string,
  verificationToken: string,
  deps: DomainVerifyDeps = defaultDomainVerifyDeps
): Promise<DomainCheckOutcome> {
  const expectedCname = (
    env.EDGE_CNAME_TARGET ?? "edge.sentinelauth.com"
  ).toLowerCase();
  const expectedTxt = `sentinel-verify=${verificationToken}`;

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

  // 3. Health probe check (with SSRF IP blocklist & 4 KB body cap)
  let probeOk = false;
  let probeMessage: string;
  try {
    const addresses = await deps.lookup(domain);
    if (
      addresses.length === 0 ||
      addresses.some((a) => isDisallowedProbeAddress(a.address, a.family))
    ) {
      probeMessage = `Domain ${domain} resolved to a disallowed or private IP address.`;
    } else {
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
    }
  } catch (err: unknown) {
    if (err instanceof ProbeBlockedAddressError) {
      probeMessage = `Domain ${domain} resolved to a disallowed or private IP address.`;
    } else {
      probeMessage = `Could not reach https://${domain}/health over HTTPS.`;
    }
  }

  return {
    checks: [
      { name: "cname", ok: cnameOk, message: cnameMessage },
      { name: "txt", ok: txtOk, message: txtMessage },
      { name: "probe", ok: probeOk, message: probeMessage },
    ],
    cnameOk,
    txtOk,
    probeOk,
  };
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
  // What the checks justify; null means "leave the status as it is".
  // The final status is decided under the row lock (below) from the locked
  // status, not from this pre-check snapshot, so a concurrent background
  // re-verification that degraded the domain is never silently undone.
  let proposedStatus: "active" | "verified" | null = null;
  let allChecksOk = false;

  if (env.DEV_SKIP_DOMAIN_CHECKS && env.NODE_ENV !== "production") {
    checks = [
      { name: "cname", ok: true, message: "CNAME check skipped in dev mode." },
      { name: "txt", ok: true, message: "TXT check skipped in dev mode." },
      { name: "probe", ok: true, message: "Health probe skipped in dev mode." },
    ];
    proposedStatus = "active";
    allChecksOk = true;
  } else {
    const outcome = await runDomainChecks(
      domain,
      tenant.domainVerificationToken,
      deps
    );
    checks = outcome.checks;
    const { cnameOk, txtOk, probeOk } = outcome;

    if (cnameOk && txtOk && probeOk) {
      proposedStatus = "active";
      allChecksOk = true;
    } else if (cnameOk && txtOk) {
      proposedStatus = "verified";
    }
  }

  return adminDb.transaction(async (tx) => {
    const [locked] = await tx
      .select({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
        domainVerificationToken: tenants.domainVerificationToken,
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

    if (
      locked.customDomain !== domain ||
      locked.domainVerificationToken !== tenant.domainVerificationToken
    ) {
      throw new ConflictError(
        "Domain changed during verification, please verify again",
        "DOMAIN_CHANGED"
      );
    }

    // Decide under the lock. Never downgrade an already active domain.
    const finalStatus: DomainStatus =
      proposedStatus === null ||
      (locked.domainStatus === "active" && proposedStatus !== "active")
        ? locked.domainStatus
        : proposedStatus;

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

    const claimsOwnership =
      OWNED_DOMAIN_STATUSES.includes(finalStatus) &&
      !OWNED_DOMAIN_STATUSES.includes(locked.domainStatus);
    if (claimsOwnership) {
      const [owner] = await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(
          and(
            eq(tenants.customDomain, domain),
            inArray(tenants.domainStatus, OWNED_DOMAIN_STATUSES)
          )
        )
        .limit(1);
      if (owner && owner.id !== tenantId) {
        throw new ConflictError(
          "This domain is already verified by another tenant",
          "DOMAIN_IN_USE"
        );
      }
    }

    let updated;
    try {
      [updated] = await tx
        .update(tenants)
        .set({
          domainStatus: finalStatus,
          domainCheckedAt: now,
          domainVerifiedAt:
            finalStatus === "verified" || finalStatus === "active"
              ? (locked.domainVerifiedAt ?? now)
              : locked.domainVerifiedAt,
          // A fully successful manual verification also clears the
          // background re-verification failure streak (Section 7.10).
          ...(allChecksOk ? { domainCheckFailures: 0 } : {}),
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
    } catch (err: unknown) {
      // Lost a race with another tenant verifying the same domain.
      const pgCode =
        (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === "23505") {
        throw new ConflictError(
          "This domain is already verified by another tenant",
          "DOMAIN_IN_USE"
        );
      }
      throw err;
    }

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
        domainCheckFailures: 0,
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
