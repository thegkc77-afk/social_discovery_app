import { uploadProfilePhotos, type ProfilePhotoInput } from './profilePhotos';
import { API_BASE_URL } from '../config/api';
import type { OnboardingProgress } from '../utils/onboarding-route';
import { DEMO_MODE } from '../config/demo';
import { DEMO_PROFILE } from '../data/demoData';
import { getAccessToken, getUserCache, saveUserCache } from '../utils/storage';
import { fetchWithTimeout } from '../utils/http';
import { getLocationName, getLocationCoordinates } from '../utils/location';
import { User, updateActiveUser } from '../data/mockData';

/**
 * The signed-in user's own profile, kept in memory for the session. A tab
 * switch used to remount the screen and pay for the same read again, so the
 * profile is reused while it is fresh. `maxAgeMs` is opt-in: 0 always asks
 * the server.
 */
let profileCache: { at: number; user: User } | null = null;

/** Drops the in-memory copy after a write so the next read is fresh. */
export function invalidateProfileCache(): void {
  profileCache = null;
}

export const fetchUserProfile = async (_userId?: string, maxAgeMs = 0): Promise<User | null> => {
  if (DEMO_MODE) {
    await saveUserCache(DEMO_PROFILE);
    updateActiveUser(DEMO_PROFILE as any);
    return DEMO_PROFILE;
  }
  if (maxAgeMs > 0 && profileCache && Date.now() - profileCache.at < maxAgeMs) {
    return profileCache.user;
  }
  try {
    const token = await getAccessToken();
    if (token) {
      const res = await fetchWithTimeout(`${API_BASE_URL}/profile`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.success && data.data) {
        const u = data.data;
        const photos = Array.isArray(u.photos)
          ? u.photos.map((p: any) => (typeof p === 'string' ? p : p.photo_url || p.url))
          : [];
        const primaryAvatar = photos[0] || u.avatar || '';

        const userObj: User = {
          id: u.id,
          name: u.name || '',
          age: u.dateOfBirth
            ? Math.floor((Date.now() - new Date(u.dateOfBirth).getTime()) / 31557600000)
            : 0,
          avatar: primaryAvatar,
          detailImage: photos[1] || primaryAvatar,
          distance: '0 km away',
          location: getLocationName(u.location),
          locationCoordinates: getLocationCoordinates(u.location),
          online: true,
          vibes: u.interests && u.interests.length > 0 ? u.interests : [],
          bio: u.bio || '',
          likes: 0,
          commentsCount: 0,
          hasLiked: false,
          messages: [],
          verificationStatus: u.verificationStatus === 'verified' && u.isVerified === true
            ? 'verified' : u.verificationStatus === 'pending' || u.verificationStatus === 'failed'
              ? u.verificationStatus : 'unverified',
          intent: (u.intents && u.intents[0]) || '',
          connectionIntents: u.intents && u.intents.length > 0 ? u.intents : [],
          isAvailable: true,
          phoneVerified: Boolean(u.phone),
          profileVerified: u.verificationStatus === 'verified' && u.isVerified === true,
          profilePhotos: photos,
          talkNowAvailable: photos.length >= 2,
        };

        await saveUserCache(userObj);
        updateActiveUser(userObj as any);
        profileCache = { at: Date.now(), user: userObj };
        return userObj;
      }
    }
  } catch (err) {
    console.warn('[UsersService] Error fetching profile:', err);
  }

  const cached = await getUserCache();
  return cached ? { ...cached, isVerified: false, profileVerified: false, verified: false, verificationStatus: 'unverified' } : null;
};

export class ProfileRequestError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'ProfileRequestError';
  }
}

async function requestOwnProfile<T>(suffix: string, method: 'GET' | 'PUT' | 'POST', body?: unknown): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new ProfileRequestError('Please sign in again to continue.', 401);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${API_BASE_URL}/profile${suffix}`, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success !== true) {
      throw new ProfileRequestError(
        response.status < 500 && typeof payload?.message === 'string'
          ? payload.message
          : 'Could not save your changes. Please try again.',
        response.status,
      );
    }
    return payload as T;
  } catch (error) {
    if (error instanceof ProfileRequestError) throw error;
    throw new ProfileRequestError('Could not reach VibeMatch. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
}

async function updateSavedProfileCache(patch: object): Promise<void> {
  invalidateProfileCache();
  try {
    const merged = { ...(await getUserCache()), ...patch };
    await saveUserCache(merged);
    updateActiveUser(merged);
  } catch {
    // The server has already committed the change; a local cache failure
    // should not report the server mutation as failed.
    console.warn('[UsersService] Saved profile could not be cached locally.');
  }
}

export const updateBasicProfile = async (profileData: {
  name?: string;
  dateOfBirth?: string;
  gender?: string;
  bio?: string;
  occupation?: string;
  education?: string;
  relationshipGoal?: string;
}): Promise<boolean> => {
  const { data } = await requestOwnProfile<{ data: object }>('', 'PUT', profileData);
  await updateSavedProfileCache(data);
  return true;
};

export const saveUserPhotos = async (photos: ProfilePhotoInput[], progress?: (fraction: number) => void): Promise<string[]> => {
  invalidateProfileCache();
  const saved = await uploadProfilePhotos(photos, progress);
  const cached = (await getUserCache()) || {};
  const merged = {
    ...cached,
    avatar: saved[0] || '',
    profilePhotos: saved,
    photos: saved,
    talkNowAvailable: saved.length >= 2,
  };
  try {
    await saveUserCache(merged);
    updateActiveUser(merged);
  } catch {
    // The server committed the upload; transient local storage failure does
    // not turn a successful replacement into an ambiguous retry.
  }
  return saved;
};

export type PhotoSaveOutcome = {
  /** One entry per slot, a saved ref or null where nothing could be saved. */
  refs: (string | null)[];
  saved: string[];
  failed: { position: number; message: string }[];
};

/**
 * Saves the photo set in the order given, first photo is the main one.
 *
 * The whole set goes in one request when it can, which is one upload and one
 * progress bar. If that request fails, the photos are saved one at a time so a
 * single bad file cannot cost the rest: every photo that lands is kept, and the
 * failed slots come back with their message so the screen can offer a retry.
 */
export const saveUserPhotosResilient = async (
  images: (ProfilePhotoInput | null)[],
  progress?: (fraction: number) => void,
): Promise<PhotoSaveOutcome> => {
  const present = images.filter((image): image is ProfilePhotoInput => image !== null);
  try {
    const saved = await saveUserPhotos(present, progress);
    const refs: (string | null)[] = [];
    let cursor = 0;
    for (const image of images) refs.push(image === null ? null : (saved[cursor++] ?? null));
    return { refs, saved, failed: [] };
  } catch (batchError) {
    const refs: (string | null)[] = images.map((image) => (typeof image === 'string' ? image : null));
    const failed: { position: number; message: string }[] = [];
    for (let position = 0; position < images.length; position += 1) {
      const image = images[position];
      if (!image || typeof image === 'string') continue;
      const payload: ProfilePhotoInput[] = [];
      const slots: number[] = [];
      for (let index = 0; index < images.length; index += 1) {
        const value = index === position ? image : refs[index];
        if (!value) continue;
        payload.push(value);
        slots.push(index);
      }
      try {
        const saved = await saveUserPhotos(payload, progress);
        slots.forEach((slot, index) => { refs[slot] = saved[index] ?? null; });
      } catch (error) {
        failed.push({
          position,
          message: error instanceof Error ? error.message : 'That photo could not be saved.',
        });
      }
    }
    const saved = refs.filter((ref): ref is string => Boolean(ref));
    if (!saved.length && failed.length) {
      throw new Error(failed[0].message || (batchError instanceof Error ? batchError.message : 'Could not save photos.'));
    }
    return { refs, saved, failed };
  }
};

export const saveUserInterests = async (interests: string[]): Promise<boolean> => {
  const { data } = await requestOwnProfile<{ data: string[] }>('/interests', 'PUT', { interests });
  await updateSavedProfileCache({ vibes: data, interests: data });
  return true;
};

export const saveUserIntents = async (intents: string[]): Promise<boolean> => {
  const { data } = await requestOwnProfile<{ data: string[] }>('/intent', 'PUT', { intents });
  await updateSavedProfileCache({ connectionIntents: data, intents: data, intent: data[0] || '' });
  return true;
};

export const saveUserLocation = async (
  locationName: string,
  latitude: number,
  longitude: number,
  source: 'gps' | 'manual',
): Promise<boolean> => {
  const { data } = await requestOwnProfile<{ data: unknown }>('/location', 'PUT', {
    locationName, latitude, longitude, source,
  });
  await updateSavedProfileCache({ location: data });
  return true;
};

export const fetchProfileCompletion = (): Promise<OnboardingProgress> =>
  requestOwnProfile<OnboardingProgress>('/completion', 'GET');

export const completeProfileOnboarding = (): Promise<OnboardingProgress> =>
  requestOwnProfile<OnboardingProgress>('/onboarding/complete', 'POST', {});

type CatalogItem = { id: string; name: string };

/**
 * The interest and intent lists change with a deploy, not during a session,
 * so each one is fetched once and reused. Onboarding and Edit Profile both
 * asked for them, which made those screens wait on reads that never differ.
 */
const CATALOG_TTL_MS = 10 * 60_000;
const catalogCache = new Map<string, { at: number; items: CatalogItem[] }>();

function cachedCatalog(key: string): CatalogItem[] | null {
  const hit = catalogCache.get(key);
  return hit && Date.now() - hit.at < CATALOG_TTL_MS ? hit.items : null;
}

function rememberCatalog(key: string, items: CatalogItem[]): CatalogItem[] {
  catalogCache.set(key, { at: Date.now(), items });
  return items;
}

export const fetchAvailableInterests = async (): Promise<CatalogItem[]> => {
  const cached = cachedCatalog('interests');
  if (cached) return cached;
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/interests`, {}, 8000);
    const data = await res.json();
    if (data.success && Array.isArray(data.data)) {
      return rememberCatalog('interests', data.data);
    }
  } catch (e) {
    console.warn('[UsersService] fetchAvailableInterests network error:', e);
  }

  return rememberCatalog('interests', [
    { id: 'gaming', name: 'Gaming' },
    { id: 'dancing', name: 'Dancing' },
    { id: 'music', name: 'Music' },
    { id: 'movies', name: 'Movies' },
    { id: 'photography', name: 'Photography' },
    { id: 'books', name: 'Books' },
    { id: 'traveling', name: 'Traveling' },
    { id: 'gym_fitness', name: 'Gym & Fitness' },
  ]);
};

export const fetchAvailableIntents = async (): Promise<CatalogItem[]> => {
  const cached = cachedCatalog('intents');
  if (cached) return cached;
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/intents`, {}, 8000);
    const data = await res.json();
    if (data.success && Array.isArray(data.data)) {
      return rememberCatalog('intents', data.data);
    }
  } catch (e) {
    console.warn('[UsersService] fetchAvailableIntents network error:', e);
  }

  return rememberCatalog('intents', [
    { id: 'friendship', name: 'Friendship' },
    { id: 'someone_to_talk_to', name: 'Someone to Talk To' },
    { id: 'gaming_partner', name: 'Gaming Partner' },
    { id: 'study_partner', name: 'Study Partner' },
    { id: 'activity_partner', name: 'Activity Partner' },
    { id: 'dating', name: 'Dating' },
    { id: 'life_partner', name: 'Life Partner' },
    { id: 'friends_with_benefits', name: 'Friends with Benefits' },
    { id: 'networking', name: 'Networking' },
  ]);
};
