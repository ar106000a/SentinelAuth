import { Context, Next } from "hono";
import { computeTransportContext } from "../lib/transport";

/**
 * Computes per-request transport context (hostMatch, effective mode, cookieAllowed)
 * from the tenant loaded by `tenantContext` and the request Host / X-Forwarded-Host headers.
 * Must run immediately after `tenantContext`.
 */
export async function transportContext(c: Context, next: Next) {
  const tenantMeta = c.get("tenantTransportMeta");
  const ctx = computeTransportContext(tenantMeta, {
    host: c.req.header("Host"),
    xForwardedHost: c.req.header("X-Forwarded-Host"),
    xEdgeSecret: c.req.header("X-Edge-Secret"),
  });

  c.set("transportContext", ctx);
  await next();
}
