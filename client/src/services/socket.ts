import { io, Socket } from 'socket.io-client';
import { DEMO_MODE } from '../config/demo';
import { getAccessToken, clearAuthStorage } from '../utils/storage';
import { getApiBaseUrl, getSocketBaseUrl } from '../config/api';
import { fetchWithTimeout } from '../utils/http';

let socketInstance: Socket | null = null;
let socketToken: string | null = null;

export const connectSocket = async (): Promise<Socket | null> => {
  if (DEMO_MODE) {
    return null;
  }
  try {
    const token = await getAccessToken();
    if (!token || token === 'mock-otp-token') {
      disconnectSocket();
      return null;
    }
    if (socketToken !== token) disconnectSocket();

    if (socketInstance) {
      if (socketInstance.connected) {
        return socketInstance;
      }
      socketInstance.connect();
      return socketInstance;
    }

    const socketUrl = getSocketBaseUrl();

    if (!socketUrl) return null;
    socketToken = token;
    const next = io(socketUrl, {
      auth: { token },
      transports: ['polling', 'websocket'],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1500,
      timeout: 10000,
    });

    socketInstance = next;
    next.on('connect_error', (err) => {
      if (socketInstance === next && err.data?.code === 401) {
        disconnectSocket();
        void getAccessToken().then((current) => {
          if (current === token) return clearAuthStorage();
        });
      }
    });

    return socketInstance;
  } catch (error) {
    console.error('[Socket] Error in connectSocket:', error);
    return null;
  }
};

export const getSocket = (): Socket | null => {
  return socketInstance;
};

export const disconnectSocket = (): void => {
  socketToken = null;
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
};

/**
 * Chat over plain HTTP.
 *
 * A serverless deployment cannot hold a Socket.IO connection open, so the chat
 * screen uses these endpoints instead: POST to send, GET with ?afterSeq= to
 * poll. Membership, blocks and the idempotent clientMessageId all stay on the
 * server, so the conversation rules are identical either way.
 */

export interface HttpChatMessage {
  id: string;
  matchId?: string;
  senderId: string;
  content: string;
  createdAt: string;
  clientMessageId?: string;
  deliveredAt?: string;
  seq?: number;
  replyTo?: { id: string; senderId: string; content: string } | null;
  kind?: 'text' | 'image' | 'sticker';
  stickerId?: string;
  mediaUrl?: string;
}

/** Poll cadence while a chat screen is open. */
export const CHAT_POLL_INTERVAL_MS = 4000;

export class ChatHttpError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ChatHttpError';
    this.status = status;
  }
}

interface ChatPayload {
  success?: boolean;
  message?: string;
  data?: unknown;
  cursor?: number;
}

async function chatRequest(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ChatPayload> {
  const token = await getAccessToken();
  if (!token) throw new ChatHttpError('Sign in again to open this conversation.', 401);

  const response = await fetchWithTimeout(`${getApiBaseUrl()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => {
    throw new ChatHttpError('Could not reach VibeMatch. Check your connection.', 0);
  });

  const payload = (await response.json().catch(() => null)) as ChatPayload | null;
  if (!response.ok || !payload?.success) {
    throw new ChatHttpError(payload?.message || 'Could not reach this conversation.', response.status);
  }
  return payload;
}

/** Full history for a conversation, plus the cursor to poll from. */
export const fetchChatHistory = async (matchId: string, limit = 100) => {
  const payload = await chatRequest(
    'GET',
    `/matches/${encodeURIComponent(matchId)}/messages?page=1&limit=${limit}`
  );
  const messages = Array.isArray(payload.data) ? (payload.data as HttpChatMessage[]) : [];
  return {
    messages,
    cursor: Number(payload.cursor) || (messages.length ? Number(messages[messages.length - 1].seq) || 0 : 0),
  };
};

/** Only what arrived after the cursor the client last saw. */
export const fetchChatUpdates = async (matchId: string, afterSeq: number, limit = 100) => {
  const from = Number.isFinite(afterSeq) && afterSeq > 0 ? Math.floor(afterSeq) : 0;
  const payload = await chatRequest(
    'GET',
    `/matches/${encodeURIComponent(matchId)}/messages?afterSeq=${from}&limit=${limit}`
  );
  return {
    messages: Array.isArray(payload.data) ? (payload.data as HttpChatMessage[]) : [],
    cursor: Number(payload.cursor ?? from) || 0,
  };
};

/** Send one message. A repeated clientMessageId returns the stored message. */
export const sendChatMessage = async (
  matchId: string,
  content: string,
  clientMessageId: string,
  replyToId?: string
): Promise<HttpChatMessage> => {
  const payload = await chatRequest('POST', `/matches/${encodeURIComponent(matchId)}/messages`, {
    content,
    clientMessageId,
    ...(replyToId ? { replyToId } : {}),
  });
  const stored = payload.data as HttpChatMessage | undefined;
  if (!stored?.id) throw new ChatHttpError('Could not send that message.', 0);
  return stored;
};

/** Send one of the bundled stickers. */
export const sendStickerMessage = async (
  matchId: string,
  stickerId: string,
  clientMessageId: string,
  replyToId?: string
): Promise<HttpChatMessage> => {
  const payload = await chatRequest('POST', `/matches/${encodeURIComponent(matchId)}/messages`, {
    stickerId,
    clientMessageId,
    ...(replyToId ? { replyToId } : {}),
  });
  const stored = payload.data as HttpChatMessage | undefined;
  if (!stored?.id) throw new ChatHttpError('Could not send that sticker.', 0);
  return stored;
};

/** Uploading a picture is the one request that carries real bytes: a slow
 * mobile connection needs longer than the 30s a read is given. */
export const IMAGE_UPLOAD_TIMEOUT_MS = 120_000;

/** Send a picture from the phone. The server re-encodes it before storing. */
export const sendChatImage = async (
  matchId: string,
  file: { uri: string; name: string; type: string },
  replyToId?: string
): Promise<HttpChatMessage> => {
  const token = await getAccessToken();
  if (!token) throw new ChatHttpError('Sign in again to open this conversation.', 401);
  const form = new FormData();
  form.append('image', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  if (replyToId) form.append('replyToId', replyToId);
  const response = await fetchWithTimeout(
    `${getApiBaseUrl()}/matches/${encodeURIComponent(matchId)}/messages/media`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form },
    IMAGE_UPLOAD_TIMEOUT_MS,
  ).catch(() => {
    throw new ChatHttpError('Could not reach VibeMatch. Check your connection.', 0);
  });
  const payload = (await response.json().catch(() => null)) as ChatPayload | null;
  if (!response.ok || !payload?.success || !payload.data) {
    throw new ChatHttpError(payload?.message || 'Could not send that picture.', response.status);
  }
  return payload.data as HttpChatMessage;
};

/** Existing active match with this user, or a new one. */
export const startConversation = async (userId: string): Promise<string> => {
  const payload = await chatRequest('POST', `/matches/with/${encodeURIComponent(userId)}`);
  const matchId = (payload.data as { matchId?: string } | undefined)?.matchId;
  if (!matchId) throw new ChatHttpError('Could not open this conversation.', 0);
  return matchId;
};
