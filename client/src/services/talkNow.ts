import { API_BASE_URL } from '../config/api';
import { DEMO_MODE } from '../config/demo';
import { DEMO_USERS } from '../data/demoData';
import { getAccessToken } from '../utils/storage';
import { fetchWithTimeout } from '../utils/http';

export const joinTalkNow = async (topic: string) => {
  if (DEMO_MODE) {
    return {
      success: true,
      code: '',
      matched: true,
      match: { matchId: 'demo-match-1', userId: DEMO_USERS[0].id, topic: topic || 'General' },
    };
  }
  try {
    const token = await getAccessToken();
    const res = await fetch(`${API_BASE_URL}/talk-now/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        topic: topic || 'General'
      })
    });
    const data = await res.json();
    return data;
  } catch (error) {
    console.error('[TalkNowService] joinTalkNow error:', error);
    return { success: false, code: 'NETWORK_ERROR', message: 'Network error joining Talk Now' };
  }
};

export const joinGeneralPool = async () => {
  try {
    const token = await getAccessToken();
    const res = await fetch(`${API_BASE_URL}/talk-now/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        topic: 'General'
      })
    });
    const data = await res.json();
    return data;
  } catch (error) {
    console.error('[TalkNowService] joinGeneralPool error:', error);
    return { success: false, message: 'Network error joining General' };
  }
};

export const cancelTalkNowSession = async () => {
  try {
    const token = await getAccessToken();
    const res = await fetchWithTimeout(`${API_BASE_URL}/talk-now/leave`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });
    const data = await res.json();
    return data;
  } catch (error) {
    console.error('[TalkNowService] cancelTalkNowSession error:', error);
    return { success: false, message: 'Network error cancelling Talk Now' };
  }
};

export interface TalkNowStatus {
  searching: boolean;
  session?: { id: string; topic: string; expiresAt: string };
  matched?: {
    sessionId: string;
    matchId: string;
    userId: string;
    name: string;
    avatar: string;
    topic: string;
    verified: boolean;
    distance: string;
  } | null;
}

/** What the waiting screen polls, because no socket is attached in production. */
export const getTalkNowStatus = async (): Promise<{ success: boolean; data: TalkNowStatus }> => {
  try {
    const token = await getAccessToken();
    const res = await fetch(`${API_BASE_URL}/talk-now/status`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    return await res.json();
  } catch (error) {
    console.error('[TalkNowService] getTalkNowStatus error:', error);
    return { success: false, data: { searching: false, matched: null } };
  }
};

/** Marks a matched screen as shown so a reload does not open it again. */
export const acknowledgeTalkNowMatch = async (): Promise<void> => {
  try {
    const token = await getAccessToken();
    await fetch(`${API_BASE_URL}/talk-now/ack`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });
  } catch (error) {
    console.error('[TalkNowService] acknowledgeTalkNowMatch error:', error);
  }
};
