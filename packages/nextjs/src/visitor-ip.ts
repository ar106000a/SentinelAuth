import { ConfigError, isProduction } from "./config";

const VERCEL_HEADER = "x-vercel-forwarded-for";

const advice =
  "Set it to the header your hosting writes (cf-connecting-ip behind Cloudflare), " +
  "to the number of proxies in front of your server (1 for one nginx or load " +
  "balancer), or to none if visitors connect to it directly.";

/**
 * The visitor's address, or null when it can't be known. The risk check and the
 * limits on password guessing go by it.
 *
 * Any request can carry any header, so only the hosting knows which one is
 * true. Without that setting a production server stops here: a wrong address
 * would make all visitors look like one, or let each pretend to be many.
 */
export function visitorIp(headers: Headers): string | null {
  const setting =
    process.env.SENTINEL_VISITOR_IP?.trim().toLowerCase() || onVercel(headers);

  if (!setting) {
    if (!isProduction()) return null;
    throw new ConfigError(
      `SentinelAuth: SENTINEL_VISITOR_IP is not set, so visitors can't be told apart. ${advice}`
    );
  }
  if (setting === "none") return null;
  if (setting === "x-forwarded-for") {
    throw new ConfigError(
      "SentinelAuth: SENTINEL_VISITOR_IP can't be x-forwarded-for, because visitors can add entries to it. Use the number of proxies in front of your server."
    );
  }
  if (/^\d+$/.test(setting)) {
    // Each proxy adds the address it was called from at the end.
    const chain = (headers.get("x-forwarded-for") ?? "").split(",");
    return chain[chain.length - Number(setting)]?.trim() || null;
  }

  const address = headers.get(setting)?.trim();
  return address && !address.includes(",") ? address : null;
}

/** With Cloudflare in front, Vercel only sees Cloudflare's address. */
function onVercel(headers: Headers): string | null {
  return process.env.VERCEL === "1" && !headers.has("cf-connecting-ip")
    ? VERCEL_HEADER
    : null;
}
