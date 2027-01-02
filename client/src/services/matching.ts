import { API_BASE_URL } from '../config/api';
import { DEMO_MODE } from '../config/demo';
import { DEMO_USERS } from '../data/demoData';
import { getAccessToken } from '../utils/storage';
import { fetchWithTimeout } from '../utils/http';
import { fetchAvailableIntents } from './users';
import { getLocationName, getLocationCoordinates, LocationValue } from '../utils/location';
import { currentFix } from './live-location';
import { User } from '../data/mockData';

/** Shape of a user as the API returns it: location is an object, not a string. */
interface ApiUser extends Omit<Partial<User>, 'location'> {
  location?: LocationValue;
}

/** Converts an API user into a UI-safe User: location becomes its display
    name, coordinates are preserved in locationCoordinates. */
const normalizeApiUser = (u: ApiUser): User => {
  const coordinates = getLocationCoordinates(u?.location);
  return {
    ...u,
    location: getLocationName(u?.location),
    locationCoordinates: coordinates ?? u?.locationCoordinates ?? null,
  } as User;
};

export interface MatchingCriteria {
  topic: string;
  maxDistanceKm: number;
}

export const fetchIntentOptions = async (): Promise<{ id: string; name: string }[]> =>
  // Shared, cached read: the intent catalog is a deploy-time constant, and
  // Explore asked for it again on every focus.
  fetchAvailableIntents();

export const fetchDiscoverySnapshot = async (limit = 20, intent?: string, mood?: string): Promise<{ users: User[]; locationRequired: boolean; moods: string[] }> => {
  if (DEMO_MODE) return { users: DEMO_USERS.slice(0, limit), locationRequired: false, moods: [] };
  const token = await getAccessToken();
  if (!token) throw new Error('Sign in to see nearby profiles.');
  const query = new URLSearchParams({ limit: String(limit) });
  if (intent) query.set('intent', intent);
  if (mood) query.set('mood', mood);
  // Where the phone is now, so the distance is not measured from a profile
  // coordinate that may have been set in another city months ago. A missing fix
  // is not a failure: the server falls back to the saved location.
  const fix = await currentFix();
  if (fix) {
    query.set('lat', fix.latitude.toFixed(5));
    query.set('lon', fix.longitude.toFixed(5));
  }
  const res = await fetchWithTimeout(API_BASE_URL + '/users/discovery?' + query, {
    headers: { Authorization: 'Bearer ' + token },
  });
  const data = await res.json();
  if (!res.ok || !data.success || !Array.isArray(data.data)) {
    throw new Error(data.message || 'Could not load nearby profiles.');
  }
  return { users: data.data.map((user: ApiUser) => normalizeApiUser(user)), locationRequired: Boolean(data.locationRequired), moods: Array.isArray(data.availableMoods) ? data.availableMoods : [] };
};

/** People whose name or one of whose vibes matches, from the same visible set discovery uses. */
export const searchPeople = async (query: string): Promise<User[]> => {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  if (DEMO_MODE) {
    const needle = trimmed.toLowerCase();
    return DEMO_USERS.filter((user) =>
      (user.name || '').toLowerCase().includes(needle) ||
      (user.vibes || []).some((vibe) => vibe.toLowerCase().includes(needle)));
  }
  const token = await getAccessToken();
  if (!token) throw new Error('Sign in to search.');
  const res = await fetchWithTimeout(`${API_BASE_URL}/users/search?q=${encodeURIComponent(trimmed)}`, {
    headers: { Authorization: 'Bearer ' + token },
  });
  const data = await res.json();
  if (!res.ok || !data.success || !Array.isArray(data.data)) {
    throw new Error(data.message || 'Could not search right now.');
  }
  return data.data.map((user: ApiUser) => normalizeApiUser(user));
};

export const fetchDiscoveryFeed = async (limit = 20): Promise<User[]> => {
  try { return (await fetchDiscoverySnapshot(limit)).users; }
  catch { return []; }
};

export const fetchUserMatches = async (): Promise<any[]> => {
  try {
    const token = await getAccessToken();
    if (token) {
      const res = await fetchWithTimeout(`${API_BASE_URL}/matches`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        return data.data;
      }
    }
  } catch (e) {
    console.warn('[MatchingService] fetchUserMatches error:', e);
  }
  return [];
};

export const fetchReceivedLikes = async (): Promise<any[]> => {
  return [];
};

export const joinMatchingPool = async (_userId: string, _criteria: MatchingCriteria): Promise<boolean> => {
  return true;
};

export const leaveMatchingPool = async (_userId: string): Promise<boolean> => {
  return true;
};

export const findVibeMatch = async (_userId: string, topic: string): Promise<User | null> => {
  if (DEMO_MODE) {
    const partner = DEMO_USERS.find((u) => u.vibes.some((v) => v.toLowerCase() === (topic || '').toLowerCase())) || DEMO_USERS[0];
    return { ...partner, vibes: [topic || 'General', ...partner.vibes] };
  }
  return null;
};
