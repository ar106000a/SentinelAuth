import geoip from "geoip-lite";
export interface GeoLocation {
  lat: number;
  lng: number;
  city: string | null;
  country: string | null;
}

export function lookupIp(ip?: string | null): GeoLocation | null {
  // Private/local IPs and "unknown" placeholder won't resolve — expected
  if (!ip || ip === "unknown") {
    return null;
  }

  // x-forwarded-for can be a comma-separated chain — take the first (client) IP
  const cleanIp = ip.split(",")[0].trim();

  const result = geoip.lookup(cleanIp);

  if (!result) {
    return null;
  }

  return {
    lat: result.ll[0],
    lng: result.ll[1],
    city: result.city || null,
    country: result.country || null,
  };
}

/**
 * Whether two addresses are in the same country and the city of at least one is
 * unknown. The data puts such an address at one fixed point of its country, so
 * the distance between the two says nothing.
 */
export function onlySameCountryKnown(
  previousIp: string | null,
  currentIp: string | null
): boolean {
  const previous = lookupIp(previousIp);
  const current = lookupIp(currentIp);
  if (!previous || !current) return false;
  return (
    previous.country === current.country && !(previous.city && current.city)
  );
}
