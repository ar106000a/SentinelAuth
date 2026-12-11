import crypto from "crypto";
import { env } from "../config/env";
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
    (devSkipDomainChecks && tenant.customDomain !== null)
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
    tenant.customDomain !== null && requestHost === tenant.customDomain;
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
