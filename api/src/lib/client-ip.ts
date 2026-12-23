import { BlockList, isIP } from "node:net";
import { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { env } from "../config/env";

/**
 * Return the validated client IP address.
 *
 * TRUSTED_PROXY_HOPS controls how many reverse-proxy hops sit in front of
 * this server:
 *
 *  - 0 (default / local dev):
 *      Ignore every forwarding header — they are all client-controlled.
 *      Return the raw socket address from getConnInfo().
 *      Return null if the runtime cannot provide one.
 *
 *  - N > 0 (deployed behind N known proxies):
 *      Read X-Forwarded-For, split on commas, trim, drop empty segments.
 *      Return chain[chain.length - N]  (the Nth entry from the right).
 *      Return null when the header is absent or the chain is too short.
 *      Never fall back to any other header.
 *
 * Never reads x-real-ip. Never substitutes "unknown".
 */
export function clientIp(c: Context): string | null {
  const hops =
    process.env.TRUSTED_PROXY_HOPS !== undefined
      ? Number(process.env.TRUSTED_PROXY_HOPS)
      : (env.TRUSTED_PROXY_HOPS ?? 0);

  if (hops <= 0) {
    try {
      const conn = getConnInfo(c);
      const addr = conn?.remote?.address;
      return addr ?? null;
    } catch {
      return null;
    }
  }

  const raw = c.req.header("x-forwarded-for");
  if (!raw) {
    return null;
  }

  const chain = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const idx = chain.length - hops;
  if (idx < 0) {
    return null;
  }

  return chain[idx];
}

/** Header in which a tenant's server may pass on its visitor's address. */
export const CLIENT_IP_HEADER = "X-SentinelAuth-Client-IP";

// Addresses inside a private network. A server that sends one has read its own
// proxy's address by mistake, and would send the same one for every visitor.
const PRIVATE_ADDRESSES = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
PRIVATE_ADDRESSES.addSubnet("::", 127, "ipv6"); // :: and ::1
PRIVATE_ADDRESSES.addSubnet("fc00::", 7, "ipv6");
PRIVATE_ADDRESSES.addSubnet("fe80::", 10, "ipv6");

/**
 * The address of the person using the app, or null when unknown. Use only
 * after tenantContext.
 *
 *  - Browsers and scripts (publishable key): the address they connect from.
 *    CLIENT_IP_HEADER is ignored, since anyone could put anything in it.
 *  - The tenant's own server (secret key): what it sent in CLIENT_IP_HEADER.
 *    Without a usable value the answer is null, not the server's address: that
 *    would put all users in one place, and look like travel or a shared
 *    account whenever the app changes or adds servers.
 */
export function visitorIp(c: Context): string | null {
  if (!c.get("isTenantServer")) return clientIp(c);

  const ip = (c.req.header(CLIENT_IP_HEADER) ?? "")
    .trim()
    .replace(/^::ffff:(?=\d+\.)/i, ""); // IPv4 as dual-stack servers write it
  const version = isIP(ip);
  if (version === 0 || ip.includes("%")) return null;
  return PRIVATE_ADDRESSES.check(ip, version === 4 ? "ipv4" : "ipv6")
    ? null
    : ip;
}

/**
 * Who a sign-in attempt is counted against: visitorIp(), prefixed with the
 * tenant when its server supplied it, so one tenant can't get an address
 * blocked for another. Null: nobody in particular.
 */
export function signInSource(c: Context): string | null {
  const ip = visitorIp(c);
  return ip !== null && c.get("isTenantServer")
    ? `${c.get("tenantId")}:${ip}`
    : ip;
}

/**
 * Who a dashboard login is counted against. Apart from sign-ins to customers'
 * apps, so an app's users mistyping behind a shared address can't lock its
 * owner out of the dashboard, or the other way round.
 */
export function dashboardSource(c: Context): string | null {
  const ip = clientIp(c);
  return ip !== null ? `dashboard:${ip}` : null;
}
