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
 * Puts the connection back after the app was away.
 *
 * socket.io-client stops for good once `reconnectionAttempts` runs out (10 here,
 * about fifteen seconds of trying), and nothing re-arms it: a phone that came
 * back from a dead patch stayed offline until the app was restarted, and the
 * screen it came back to kept showing what it had. A disconnected socket that
 * is connected again starts a fresh manager with a fresh attempt budget.
 */
export const resumeSocket = async (): Promise<void> => {
  if (DEMO_MODE) return;
  if (socketInstance && !socketInstance.connected) {
    socketInstance.disconnect();
    socketInstance.connect();
    return;
  }
  await connectSocket();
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

/**
 * Uploading a picture is the one request that carries real bytes: a slow
 * mobile connection needs longer than the 30s a read is given, and the host
 * refuses a body over 4.5 MB outright.
 */
export const IMAGE_UPLOAD_TIMEOUT_MS = 120_000;

/**
 * How long the upload may go without a byte of progress before it is treated as
 * dead. The two-minute total is right for a slow connection that is moving, and
 * wrong for one that has stopped: the bubble said "sending" for the whole two
 * minutes, which reads as the app being frozen rather than the network being
 * gone. The stall watchdog only runs while bytes are still being written; once
 * the body is handed over, the server's own time is the total timeout's job.
 */
export const IMAGE_UPLOAD_STALL_MS = 20_000;

/**
 * Send a picture from the phone. The server re-encodes it before storing.
 *
 * This goes through XMLHttpRequest rather than fetch. A fetch with a FormData
 * body was failing here with a bare network error that told us nothing: the
 * host answers an oversized body by replying 413 and closing while the phone is
 * still writing, and fetch reports that as a dead connection instead of a
 * response. XHR surfaces the status, the timeout and the transport failure as
 * three different outcomes, so the person sees which one it was.
 */
export const sendChatImage = async (
  matchId: string,
  file: { uri: string; name: string; type: string; bytes?: number },
  replyToId?: string
): Promise<HttpChatMessage> => {
  const token = await getAccessToken();
  if (!token) throw new ChatHttpError('Sign in again to open this conversation.', 401);
  const form = new FormData();
  form.append('image', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  if (replyToId) form.append('replyToId', replyToId);
  const size = file.bytes ? ` (${(file.bytes / 1_048_576).toFixed(1)} MB)` : '';
  const url = `${getApiBaseUrl()}/matches/${encodeURIComponent(matchId)}/messages/media`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = IMAGE_UPLOAD_TIMEOUT_MS;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const clearStall = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };
    const armStall = () => {
      clearStall();
      stallTimer = setTimeout(() => {
        stallTimer = null;
        try { xhr.abort(); } catch { /* the request already finished */ }
        reject(new ChatHttpError(`The picture upload stalled${size}. Check your connection and try again.`, 0));
      }, IMAGE_UPLOAD_STALL_MS);
    };
    armStall();
    xhr.upload.onprogress = armStall;
    xhr.upload.onload = clearStall;

    xhr.onerror = () => {
      clearStall();
      reject(new ChatHttpError(`The picture could not be uploaded${size}. Check your connection and try again.`, 0));
    };
    xhr.ontimeout = () => {
      clearStall();
      reject(new ChatHttpError(`The picture upload timed out${size}. Try again.`, 0));
    };
    xhr.onabort = () => {
      clearStall();
      reject(new ChatHttpError('The picture upload was cancelled.', 0));
    };
    xhr.onload = () => {
      clearStall();
      let payload: ChatPayload | null = null;
      try { payload = JSON.parse(xhr.responseText) as ChatPayload; } catch { payload = null; }
      if (xhr.status >= 200 && xhr.status < 300 && payload?.success && payload.data) {
        resolve(payload.data as HttpChatMessage);
        return;
      }
      if (xhr.status === 413) {
        reject(new ChatHttpError(`That picture is too large to send${size}. Try a smaller one.`, 413));
        return;
      }
      if (xhr.status === 429) {
        reject(new ChatHttpError('You are sending too quickly. Try again in a minute.', 429));
        return;
      }
      if (xhr.status >= 500) {
        reject(new ChatHttpError('The picture could not be saved just now. Try again in a moment.', xhr.status));
        return;
      }
      reject(new ChatHttpError(payload?.message || `The picture could not be sent${size}.`, xhr.status));
    };
    xhr.send(form);
  });
};

/** Existing active match with this user, or a new one. */
export const startConversation = async (userId: string): Promise<string> => {
  const payload = await chatRequest('POST', `/matches/with/${encodeURIComponent(userId)}`);
  const matchId = (payload.data as { matchId?: string } | undefined)?.matchId;
  if (!matchId) throw new ChatHttpError('Could not open this conversation.', 0);
  return matchId;
};
