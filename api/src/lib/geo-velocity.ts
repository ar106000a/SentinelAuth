const EARTH_RADIUS_KM = 6371;
const IMPOSSIBLE_TRAVEL_THRESHOLD_KMH = 900; // commercial jet speed

/**
 * How far apart two addresses can be placed although nobody moved: about 50 km
 * of error for each. In the GeoIP data, most addresses with a known city have
 * an accuracy radius of 50 km or less.
 */
const LOCATION_ERROR_KM = 100;

/** Shorter times count as this long: clocks can be slightly off. */
const MIN_ELAPSED_MS = 60 * 1000;

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_KM * c;
}

/**
 * The slowest speed in km/h that explains both sign-ins, given how roughly IP
 * addresses are located. 0 when a location or the previous sign-in is unknown.
 */
export function computeGeoVelocity(
  previousLat: number | null,
  previousLng: number | null,
  previousLoginAt: Date | null,
  currentLat: number | null,
  currentLng: number | null
): number {
  // Can't compute without both locations
  if (
    previousLat === null ||
    previousLng === null ||
    currentLat === null ||
    currentLng === null ||
    previousLoginAt === null
  ) {
    return 0.0;
  }

  const distanceKm = haversineDistanceKm(
    previousLat,
    previousLng,
    currentLat,
    currentLng
  );

  const travelledKm = Math.max(0, distanceKm - LOCATION_ERROR_KM);

  const elapsedMs = Math.max(
    MIN_ELAPSED_MS,
    Date.now() - previousLoginAt.getTime()
  );

  return travelledKm / (elapsedMs / (1000 * 60 * 60));
}

export function isImpossibleTravel(velocityKmh: number): boolean {
  return velocityKmh > IMPOSSIBLE_TRAVEL_THRESHOLD_KMH;
}
