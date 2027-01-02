import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { saveUserLocation } from './users';
import { getUserCache } from '../utils/storage';
import { getLocationName } from '../utils/location';

/**
 * Where the phone is right now, and keeping the saved profile location honest.
 *
 * A distance between two people is only as good as the coordinate it runs on.
 * Until now that coordinate was written once during onboarding and never
 * touched again, so somebody who set up in Patna and moved to Jehanabad kept
 * Patna - and the app showed a distance measured from a place they had left.
 *
 * Two jobs live here:
 *  - `currentFix()` gives the discovery request a coordinate from the phone, so
 *    the distance is measured from where the person is now. It never prompts
 *    twice, never throws, and returns null when there is nothing to give.
 *  - `refreshStoredLocation()` pushes that fix back to the profile, at most once
 *    every half hour, and never over a city the person chose by hand.
 */
export interface LiveFix {
  latitude: number;
  longitude: number;
  capturedAt: number;
}

const FIX_TTL_MS = 15 * 60 * 1000;
const PROFILE_PUSH_INTERVAL_MS = 30 * 60 * 1000;

let cachedFix: LiveFix | null = null;
let lastProfilePushAt = 0;
let permissionRefused = false;

/** The fix already in hand, if it is recent enough to use again. */
export const recentFix = (): LiveFix | null =>
  cachedFix && Date.now() - cachedFix.capturedAt < FIX_TTL_MS ? cachedFix : null;

async function hasPermission(): Promise<boolean> {
  if (permissionRefused) return false;
  try {
    const current = await Location.getForegroundPermissionsAsync();
    if (current.status === 'granted') return true;
    if (!current.canAskAgain) {
      permissionRefused = true;
      return false;
    }
    const asked = await Location.requestForegroundPermissionsAsync();
    if (asked.status === 'granted') return true;
    permissionRefused = true;
    return false;
  } catch {
    return false;
  }
}

/**
 * One foreground fix, or null. Balanced accuracy is deliberate: a discovery
 * distance is answered in kilometres, and a high-accuracy read costs battery
 * and time for precision nothing on this screen can show.
 */
export async function currentFix(): Promise<LiveFix | null> {
  if (Platform.OS === 'web') return null;
  const recent = recentFix();
  if (recent) return recent;
  if (!(await hasPermission())) return null;
  try {
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    cachedFix = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      capturedAt: Date.now(),
    };
    return cachedFix;
  } catch {
    return null;
  }
}

async function labelFor(fix: LiveFix, fallback: string): Promise<string> {
  try {
    const [place] = await Location.reverseGeocodeAsync({ latitude: fix.latitude, longitude: fix.longitude });
    const city = place?.city || place?.subregion || place?.region;
    if (!city) return fallback;
    const region = place?.region && place.region !== city ? place.region : '';
    return [city, region].filter(Boolean).join(', ');
  } catch {
    return fallback;
  }
}

/**
 * Writes the phone's current position to the profile, so a distance somebody
 * else sees is measured from the right place. Throttled, silent on failure, and
 * it leaves a hand-picked city alone: that was the person's own answer.
 */
export async function refreshStoredLocation(): Promise<void> {
  if (Platform.OS === 'web') return;
  if (Date.now() - lastProfilePushAt < PROFILE_PUSH_INTERVAL_MS) return;
  const fix = await currentFix();
  if (!fix) return;
  const cached = await getUserCache();
  const stored = cached?.location;
  if (stored && typeof stored === 'object' && (stored as { source?: string }).source === 'manual') return;
  const label = await labelFor(fix, getLocationName(stored) || 'Current area');
  try {
    await saveUserLocation(label, fix.latitude, fix.longitude, 'gps');
    lastProfilePushAt = Date.now();
  } catch {
    // Not worth an error: the old location still works, and discovery is
    // already measuring from the live fix.
  }
}
