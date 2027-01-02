export interface Coordinates { latitude: number; longitude: number }
export type LocationSource = 'gps' | 'manual';
export const DISCOVERY_RADII = [1, 2, 5, 10, 15, 20, 30, 50, 100] as const;
export const DEFAULT_RADIUS = 5;
export const MAX_LOCATION_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function parseCoordinates(latitude: unknown, longitude: unknown): Coordinates | null {
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

export function freshCoordinates(location?: { latitude?: number; longitude?: number; updatedAt: string } | null, now = Date.now()): Coordinates | null {
  if (!location) return null;
  const time = Date.parse(location.updatedAt);
  if (!Number.isFinite(time) || time > now || now - time > MAX_LOCATION_AGE_MS) return null;
  return parseCoordinates(location.latitude, location.longitude);
}

export function distanceKm(a: Coordinates, b: Coordinates): number {
  const rad = (degrees: number) => degrees * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

/**
 * How far away someone is: "1.4 km" under ten kilometres, "45 km" above it, and
 * "Under 1 km" below one. The band form ("Within 10 km") was too coarse to be
 * useful - a person 3 km away read as 10 - and a whole kilometre above ten is
 * still coarse enough that it cannot be combined with another reading to place
 * someone.
 */
export function privateDistanceLabel(distance: number): string {
  if (!Number.isFinite(distance) || distance < 0) return '';
  if (distance < 1) return 'Under 1 km';
  if (distance < 10) {
    const tenths = Math.round(distance * 10) / 10;
    return `${Number.isInteger(tenths) ? tenths.toFixed(0) : tenths.toFixed(1)} km`;
  }
  return `${Math.round(distance)} km`;
}
