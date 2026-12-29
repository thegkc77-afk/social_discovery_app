import { API_BASE_URL } from '../config/api';
import { getAccessToken } from '../utils/storage';

/**
 * Place search for the manual-location screens.
 *
 * The lookup runs on the server rather than on the device: expo-location's
 * geocodeAsync leans on the phone's own geocoder, which is missing on some
 * Android builds and silently returns nothing on others. The server answers for
 * city names and PIN codes alike.
 */

export interface PlaceResult {
  name: string;
  latitude: number;
  longitude: number;
}

const TIMEOUT_MS = 8000;
const UNAVAILABLE = 'Could not search for that place right now.';

export const searchPlaces = async (rawQuery: string): Promise<PlaceResult[]> => {
  const query = rawQuery.trim().replace(/\s+/g, ' ');
  if (query.length < 2) return [];

  const token = await getAccessToken();
  if (!token) throw new Error('Please sign in again to search for a place.');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE_URL}/geo/search?q=${encodeURIComponent(query)}`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success !== true || !Array.isArray(payload.data)) {
      throw new Error(UNAVAILABLE);
    }
    return (payload.data as PlaceResult[]).filter(
      (place) => place
        && typeof place.name === 'string'
        && place.name.trim().length > 0
        && Number.isFinite(place.latitude)
        && Number.isFinite(place.longitude),
    );
  } catch (error) {
    if (error instanceof Error && error.message === UNAVAILABLE) throw error;
    throw new Error('Could not search for that place. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
};
