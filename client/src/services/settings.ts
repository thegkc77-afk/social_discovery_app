import { API_BASE_URL } from '../config/api';
import { getAccessToken } from '../utils/storage';
import { fetchWithTimeout } from '../utils/http';
import { invalidateProfileCache } from './users';

/**
 * Settings API calls. Every screen in the Settings module reads and writes
 * through here, so what the user sees is what the backend actually stored.
 */
async function request<T>(path: string, method: 'GET' | 'PUT' | 'POST' | 'DELETE', body?: unknown): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new Error('Please sign in again to change your settings.');
  const response = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    throw new Error(payload?.message || 'Could not save your settings. Please try again.');
  }
  return payload as T;
}

export type MatchingPreferences = {
  interestedIn: string[];
  minAge: number;
  maxAge: number;
  relationshipIntent: string[];
  preferredInterests: string[];
  preferredHobbies: string[];
};

export type DatingPreferences = {
  relationshipGoals: string[];
  datingIntentions: string[];
  connectionType: string[];
  communicationPreferences: string[];
  lifestylePreferences: string[];
};

export type ProfileTags = { hobbies: string[]; gaming: string[] };
export type ProfilePrompt = { promptKey: string; answer: string };

export const getMatchingPreferences = async (): Promise<MatchingPreferences> =>
  (await request<{ data: MatchingPreferences }>('/profile/matching-preferences', 'GET')).data;

export const saveMatchingPreferences = async (patch: Partial<MatchingPreferences>): Promise<MatchingPreferences> =>
  (await request<{ data: MatchingPreferences }>('/profile/matching-preferences', 'PUT', patch)).data;

export const getDatingPreferences = async (): Promise<DatingPreferences> =>
  (await request<{ data: DatingPreferences }>('/profile/dating-preferences', 'GET')).data;

export const saveDatingPreferences = async (patch: Partial<DatingPreferences>): Promise<DatingPreferences> =>
  (await request<{ data: DatingPreferences }>('/profile/dating-preferences', 'PUT', patch)).data;

export const getProfileTags = async (): Promise<ProfileTags> =>
  (await request<{ data: ProfileTags }>('/profile/tags', 'GET')).data;

export const saveProfileTags = async (patch: Partial<ProfileTags>): Promise<ProfileTags> => {
  const tags = (await request<{ data: ProfileTags }>('/profile/tags', 'PUT', patch)).data;
  // The profile screen shows these next to the onboarding interests, so the
  // copy it reads on the way back must not be the one from before the save.
  invalidateProfileCache();
  return tags;
};

export const getProfilePrompts = async (): Promise<ProfilePrompt[]> =>
  (await request<{ data: ProfilePrompt[] }>('/profile/prompts', 'GET')).data;

export const saveProfilePrompts = async (prompts: ProfilePrompt[]): Promise<ProfilePrompt[]> => {
  const saved = (await request<{ data: ProfilePrompt[] }>('/profile/prompts', 'PUT', { prompts })).data;
  invalidateProfileCache();
  return saved;
};

/** Emails a fresh 6-digit code to the account's own address before a deletion. */
export const requestDeletionCode = async (): Promise<{ expiresInMinutes: number }> => {
  const payload = await request<{ expiresInMinutes?: number }>('/profile/account/otp', 'POST', {});
  return { expiresInMinutes: payload.expiresInMinutes ?? 10 };
};

export const deleteAccountWithCode = async (otp: string, reason: string): Promise<void> => {
  await request('/profile/account', 'DELETE', { confirm: 'DELETE', otp, reason });
};

/** Catalogs the pickers offer. Free text is still allowed by the API. */
export const INTERESTED_IN_OPTIONS = ['Men', 'Women', 'Non-binary', 'Everyone'];

export const RELATIONSHIP_GOAL_OPTIONS = [
  'Long-term relationship',
  'Short-term relationship',
  'Marriage',
  'Casual dating',
  'Friendship',
  'Still figuring it out',
];

export const DATING_INTENTION_OPTIONS = [
  'Looking for something serious',
  'Open to possibilities',
  'Something casual',
  'Friends first',
];

export const CONNECTION_TYPE_OPTIONS = ['Chat first', 'Meet in person', 'Voice or video calls', 'Slow burn'];

export const COMMUNICATION_OPTIONS = ['Texting', 'Voice notes', 'Phone calls', 'Video calls'];

export const LIFESTYLE_OPTIONS = [
  'Non-smoker',
  'Social drinker',
  'Fitness focused',
  'Vegetarian',
  'Pet friendly',
  'Night owl',
  'Early riser',
];

export const HOBBY_OPTIONS = [
  'Cooking',
  'Reading',
  'Photography',
  'Hiking',
  'Cycling',
  'Painting',
  'Dancing',
  'Gardening',
  'Cricket',
  'Football',
  'Chess',
  'Volunteering',
];

export const GAMING_OPTIONS = [
  'BGMI',
  'Valorant',
  'Free Fire',
  'Call of Duty Mobile',
  'Minecraft',
  'FIFA',
  'Among Us',
  'PC gaming',
  'Console gaming',
];

/**
 * Built-in prompt questions. The API serves no catalog: a prompt is whatever
 * question the user ends up with, stored as text (prompt_key, up to 60
 * characters), which is also why a question they write themselves needs no
 * server change. Keep every entry inside that limit.
 */
export const PROMPT_OPTIONS = [
  'A perfect first date is',
  'The way to my heart is',
  'My most controversial opinion is',
  'I am looking for someone who',
  'Two truths and a lie',
  'My go-to chai or coffee order is',
  'The last thing that made me laugh out loud was',
  'A Sunday well spent looks like',
  'My favourite place in my city is',
  'The one food I will never share is',
  'A show I can rewatch any number of times is',
  'My most useless talent is',
  'The best trip I have taken so far was',
  'Something I want to learn this year is',
  'My friends would describe me as',
  'The song on repeat for me right now is',
  'A small thing that instantly makes my day is',
  'My idea of a perfect weekend together is',
  'The most Indian thing about me is',
];

/** Longest question the server stores in prompt_key. */
export const MAX_PROMPT_QUESTION_LENGTH = 60;

export type OwnProfile = {
  id: string;
  name: string;
  email?: string | null;
  dateOfBirth?: string | null;
  gender?: string;
  bio?: string;
  occupation?: string;
  education?: string;
  relationshipGoal?: string;
  photos: string[];
  interests: string[];
  intents: string[];
  location?: { name?: string | null; latitude?: number | null; longitude?: number | null } | null;
  verificationStatus?: string;
};

/** The signed-in user's own profile, exactly as the backend stores it. */
export const getOwnProfile = async (): Promise<OwnProfile> =>
  (await request<{ data: OwnProfile }>('/profile', 'GET')).data;
