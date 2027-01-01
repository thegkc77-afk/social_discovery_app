import { API_BASE_URL } from '../config/api';
import { getAccessToken } from '../utils/storage';
import { fetchWithTimeout } from '../utils/http';

export interface LikeResult {
  liked: boolean;
  matched: boolean;
  matchId?: string;
  matchedUser?: { id: string; name: string; avatar: string };
}

export interface IncomingLike {
  id: string;
  name: string;
  age: number | null;
  avatar: string;
  detailImage?: string;
  distance: string;
  bio: string;
  vibes: string[];
  connectionIntents: string[];
  verified: boolean;
  likedAt: string;
  likedBack: boolean;
}

export interface PersonProfile extends IncomingLike {
  photos: string[];
  prompts?: { promptKey: string; answer: string }[];
  liked: boolean;
  likedYou: boolean;
  matchId: string | null;
  topic: string | null;
}

export interface AppNotification {
  id: string;
  type: 'like' | 'match' | 'talk_now';
  actorId: string | null;
  actorName: string | null;
  actorAvatar: string | null;
  matchId: string | null;
  topic: string | null;
  createdAt: string;
  readAt: string | null;
}

async function authorized(path: string, init: RequestInit = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error('Sign in again to continue.');
  // A read with no deadline is a screen that spins forever when the network
  // goes quiet. This is why the Likes & Matches list could sit on its spinner
  // with no way out.
  const response = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  let body: any = null;
  try { body = await response.json(); } catch { /* non-JSON error page */ }
  if (!response.ok || !body?.success) {
    throw new Error(body?.message || 'Something went wrong. Try again.');
  }
  return body;
}

/** Sends a like. The server answers whether it completed a mutual match. */
export const sendLike = async (userId: string): Promise<LikeResult> => {
  const body = await authorized(`/likes/${encodeURIComponent(userId)}`, { method: 'POST' });
  return body.data as LikeResult;
};

export const removeLike = async (userId: string): Promise<void> => {
  await authorized(`/likes/${encodeURIComponent(userId)}`, { method: 'DELETE' });
};

export const fetchIncomingLikes = async (): Promise<IncomingLike[]> => {
  const body = await authorized('/likes/incoming');
  return Array.isArray(body.data) ? (body.data as IncomingLike[]) : [];
};

export const fetchPersonProfile = async (userId: string): Promise<PersonProfile> => {
  const body = await authorized(`/users/${encodeURIComponent(userId)}`);
  return body.data as PersonProfile;
};

export const fetchNotifications = async (): Promise<{ items: AppNotification[]; unreadCount: number }> => {
  const body = await authorized('/notifications');
  return { items: Array.isArray(body.data) ? body.data : [], unreadCount: Number(body.unreadCount ?? 0) };
};

export const fetchUnreadNotificationCount = async (): Promise<number> => {
  const body = await authorized('/notifications/unread-count');
  return Number(body?.data?.count ?? 0);
};

export const markNotificationsRead = async (ids?: string[]): Promise<number> => {
  const body = await authorized('/notifications/read', {
    method: 'POST',
    body: JSON.stringify(ids && ids.length ? { ids } : {}),
  });
  return Number(body?.data?.unreadCount ?? 0);
};
