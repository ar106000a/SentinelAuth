import crypto from "crypto";
import { getDomain } from "tldts";
import { env } from "../config/env";
import type {
  TransportCarrier,
  TransportMigration,
  TransportWire,
} from "@sentinelauth/types";
import type {
  DomainStatus,
  TenantSettingsJson,
  TokenTransportChoice,
} from "../db/schema/tenants";

export interface TenantTransportFields {
  customDomain: string | null;
  domainStatus: DomainStatus;
  transportVersion: number;
  settings: Pick<TenantSettingsJson, "tokenTransport">;
}

export interface TransportContextValue {
  requestHost: string;
  hostMatch: boolean;
  mode: TokenTransportChoice;
  cookieAllowed: boolean;
  customDomain: string | null;
  domainStatus: DomainStatus;
  transportVersion: number;
}

/**
 * Whether the tenant's domain configuration supports cookie transport.
 * In non-production with DEV_SKIP_DOMAIN_CHECKS=true, any non-null customDomain is capable.
 */
export function cookieCapable(
  tenant: Pick<TenantTransportFields, "domainStatus" | "customDomain">,
  devSkipDomainChecks: boolean = env.DEV_SKIP_DOMAIN_CHECKS &&
    env.NODE_ENV !== "production"
): boolean {
  return (
    tenant.domainStatus === "active" ||
    (devSkipDomainChecks && Boolean(tenant.customDomain))
  );
}

/**
 * Single hook for future plan/entitlement gating of cookie transport.
 */
export function canUseCookieTransport(
  _tenant: Pick<TenantTransportFields, "domainStatus" | "customDomain">
): boolean {
  return true;
}

/**
 * Effective transport mode for a tenant: 'cookie' only when the tenant chose
 * 'cookie', is cookie-capable, and is entitled; otherwise 'body'.
 */
export function effectiveMode(
  tenant: Pick<
    TenantTransportFields,
    "domainStatus" | "customDomain" | "settings"
  >,
  devSkipDomainChecks: boolean = env.DEV_SKIP_DOMAIN_CHECKS &&
    env.NODE_ENV !== "production"
): TokenTransportChoice {
  const choice = tenant.settings?.tokenTransport ?? "body";
  if (
    choice === "cookie" &&
    cookieCapable(tenant, devSkipDomainChecks) &&
    canUseCookieTransport(tenant)
  ) {
    return "cookie";
  }
  return "body";
}

function isActiveOrDegraded(status: DomainStatus): boolean {
  return status === "active" || status === "degraded";
}

/**
 * Whether a tenant update MUST increment `transport_version`.
 * Bumps when:
 * - `settings.tokenTransport` changes (normalized with default 'body')
 * - `customDomain` changes
 * - `domainStatus` enters or leaves 'active' or 'degraded'
 */
export function shouldBumpTransportVersion(
  prev: {
    tokenTransport?: TokenTransportChoice;
    customDomain: string | null;
    domainStatus: DomainStatus;
  },
  next: {
    tokenTransport?: TokenTransportChoice;
    customDomain: string | null;
    domainStatus: DomainStatus;
  }
): boolean {
  const prevChoice = prev.tokenTransport ?? "body";
  const nextChoice = next.tokenTransport ?? "body";
  if (prevChoice !== nextChoice) return true;
  if (prev.customDomain !== next.customDomain) return true;
  if (
    prev.domainStatus !== next.domainStatus &&
    (isActiveOrDegraded(prev.domainStatus) ||
      isActiveOrDegraded(next.domainStatus))
  ) {
    return true;
  }
  return false;
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Extracts and normalizes the request hostname (lowercase, no port).
 * Only trusts `X-Forwarded-Host` when `EDGE_SHARED_SECRET` is configured
 * and `X-Edge-Secret` matches it in constant time.
 */
export function extractRequestHost(
  headers: {
    host?: string;
    xForwardedHost?: string;
    xEdgeSecret?: string;
  },
  edgeSharedSecret: string | undefined = env.EDGE_SHARED_SECRET
): string {
  const trustForwarded =
    Boolean(edgeSharedSecret) &&
    Boolean(headers.xEdgeSecret) &&
    Boolean(headers.xForwardedHost) &&
    timingSafeEqualStrings(headers.xEdgeSecret!, edgeSharedSecret!);

  const rawHost =
    (trustForwarded ? headers.xForwardedHost : headers.host) ?? "";

  // Handle comma-separated X-Forwarded-Host by taking the first value.
  const firstHost = rawHost.split(",")[0].trim();
  // Strip port (supports host:port; avoids stripping inside bracketed IPv6 unless followed by :port).
  const withoutPort = firstHost.replace(/:\d+$/, "");
  return withoutPort.toLowerCase();
}

/**
 * Computes the per-request transport context from tenant state and request headers.
 */
export function computeTransportContext(
  tenant: TenantTransportFields,
  headers: {
    host?: string;
    xForwardedHost?: string;
    xEdgeSecret?: string;
  },
  options?: {
    edgeSharedSecret?: string;
    devSkipDomainChecks?: boolean;
  }
): TransportContextValue {
  const requestHost = extractRequestHost(
    headers,
    options?.edgeSharedSecret ?? env.EDGE_SHARED_SECRET
  );
  const hostMatch =
    Boolean(tenant.customDomain) && requestHost === tenant.customDomain;
  const mode = effectiveMode(tenant, options?.devSkipDomainChecks);
  const cookieAllowed = mode === "cookie" && hostMatch;

  return {
    requestHost,
    hostMatch,
    mode,
    cookieAllowed,
    customDomain: tenant.customDomain,
    domainStatus: tenant.domainStatus,
    transportVersion: tenant.transportVersion,
  };
}

/**
 * Compares the registrable domain of an Origin header against the tenant's
 * customDomain using `tldts` (D8).
 */
export function isSameSiteOrigin(
  originHeader: string,
  customDomain: string
): boolean {
  let originHost: string;
  try {
    originHost = new URL(originHeader).hostname.toLowerCase();
  } catch {
    return false;
  }

  const originRegistrable = getDomain(originHost, {
    allowPrivateDomains: true,
  });
  const domainRegistrable = getDomain(customDomain.toLowerCase(), {
    allowPrivateDomains: true,
  });

  if (originRegistrable && domainRegistrable) {
    return originRegistrable === domainRegistrable;
  }
  return originHost === customDomain.toLowerCase();
}

/**
 * Builds `hostUrl` per D8 & Section 6:
 * - Only emitted when `domainStatus === 'active'` and `customDomain` is non-empty.
 * - If `Origin` header is present, it must be same-site with `customDomain`.
 * - Scheme is `https`, except `http` when `DEV_SKIP_DOMAIN_CHECKS` is on (and not production).
 * - `DEV_HOST_PORT` is appended ONLY when `DEV_SKIP_DOMAIN_CHECKS` is on.
 */
export function buildHostUrl(
  ctx: Pick<TransportContextValue, "customDomain" | "domainStatus">,
  originHeader?: string,
  options?: {
    devSkipDomainChecks?: boolean;
    devHostPort?: number;
  }
): string | null {
  if (ctx.domainStatus !== "active" || !ctx.customDomain) {
    return null;
  }
  if (originHeader && !isSameSiteOrigin(originHeader, ctx.customDomain)) {
    return null;
  }

  const devSkip =
    options?.devSkipDomainChecks ??
    (env.DEV_SKIP_DOMAIN_CHECKS && env.NODE_ENV !== "production");
  const scheme = devSkip ? "http" : "https";
  const port = devSkip
    ? (options?.devHostPort ?? env.DEV_HOST_PORT)
    : undefined;
  const hostUrl = new URL(`${scheme}://${ctx.customDomain}`);
  if (port) hostUrl.port = String(port);
  return hostUrl.origin;
}

export function buildTransportWire(
  ctx: TransportContextValue,
  params: {
    carrier: TransportCarrier;
    migration: TransportMigration;
    originHeader?: string;
  }
): TransportWire {
  return {
    mode: ctx.mode,
    carrier: params.carrier,
    hostUrl: buildHostUrl(ctx, params.originHeader),
    version: ctx.transportVersion,
    migration: params.migration,
  };
}

export type RefreshMatrixResult =
  | { reject: "HOST_MISMATCH" }
  | {
      reject?: undefined;
      responseCarrier: TransportCarrier;
      migration: "none" | "pending";
    };

/**
 * Section 7.2 refresh carrier & migration matrix.
 */
export function resolveRefreshMatrix(
  inputCarrier: "body" | "cookie",
  mode: TokenTransportChoice,
  hostMatch: boolean
): RefreshMatrixResult {
  if (inputCarrier === "cookie" && mode === "cookie" && !hostMatch) {
    return { reject: "HOST_MISMATCH" };
  }
  if (inputCarrier === "body" && mode === "body") {
    return { responseCarrier: "body", migration: "none" };
  }
  if (inputCarrier === "body" && mode === "cookie" && hostMatch) {
    return { responseCarrier: "both", migration: "pending" };
  }
  if (inputCarrier === "body" && mode === "cookie" && !hostMatch) {
    return { responseCarrier: "body", migration: "none" };
  }
  if (inputCarrier === "cookie" && mode === "cookie" && hostMatch) {
    return { responseCarrier: "cookie", migration: "none" };
  }
  // Row 6 off tenant host (D3): never emit Set-Cookie off the custom host.
  if (inputCarrier === "cookie" && mode === "body" && !hostMatch) {
    return { responseCarrier: "body", migration: "none" };
  }
  // inputCarrier === "cookie" && mode === "body" && hostMatch === true
  return { responseCarrier: "both", migration: "pending" };
}
