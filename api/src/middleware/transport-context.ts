import { Context, Next } from "hono";
import { computeTransportContext } from "../lib/transport";

/**
 * Computes per-request transport context (hostMatch, effective mode, cookieAllowed)
 * from the tenant loaded by `tenantContext` and the request Host / X-Forwarded-Host headers.
 * Must run immediately after `tenantContext`.
 */
export async function transportContext(c: Context, next: Next) {
  const tenantMeta = c.get("tenantTransportMeta");
  // A phone keeps its refresh token in the Keychain or Keystore, never in a
  // cookie, whatever the tenant chose for its website.
  const settings = c.get("isMobileApp")
    ? { tokenTransport: "body" as const }
    : tenantMeta.settings;
  const ctx = computeTransportContext(
    { ...tenantMeta, settings },
    {
      host: c.req.header("Host"),
      xForwardedHost: c.req.header("X-Forwarded-Host"),
      xEdgeSecret: c.req.header("X-Edge-Secret"),
    }
  );

  c.set("transportContext", ctx);
  await next();
}
