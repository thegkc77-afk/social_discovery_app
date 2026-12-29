import { Router, Request, Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { db } from '../db/store.js';
import { notifyUser } from '../socket/index.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { notifyPush } from '../services/push.service.js';
import { WindowCounter } from '../lib/rateLimit.js';

const router = Router();

// A sticker is a bundled drawing, so a message only carries its id.
const STICKER_ID = /^[a-z0-9-]{2,40}$/;

// Chat pictures: 8 MB in, re-encoded down before it is stored, and the stored
// row is capped so one picture cannot bloat the table.
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_STORED_BYTES = 2 * 1024 * 1024;
const receiveImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 2, fieldSize: 4_096, parts: 4, headerPairs: 20 },
}).single('image');

function receiveOneImage(req: Request, res: Response) {
  return new Promise<void>((resolve, reject) =>
    receiveImage(req, res, (err: unknown) => (err ? reject(err) : resolve()))
  );
}

// HTTP sending needs its own ceiling: a socket connection was implicitly one
// client, an HTTP endpoint is not. 40 messages a minute per account is far
// above human pace and still bounded.
const sends = new WindowCounter(60_000, 20_000);
const MAX_SENDS_PER_MINUTE = 40;
router.use(authMiddleware);

async function requirePeer(req: AuthenticatedRequest, res: Response): Promise<string | null> {
  const peer = await db.getConversationPeer(String(req.params.id), req.user!.id);
  if (!peer) res.status(403).json({ success: false, message: 'Conversation unavailable' });
  return peer;
}

router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const userId = req.user.id;

  const matches = await db.getMatchesForUser(userId);
  const visible = [];
  for (const m of matches) {
    if (await db.getConversationPeer(m.id, userId)) visible.push(m);
  }
  const conversations = [];
  for (const m of visible) {
    const otherId = m.userAId === userId ? m.userBId : m.userAId;
    const otherUser = await db.findUserById(otherId);
    const lastMsg = await db.getLastMessageForMatch(m.id);

    conversations.push({
      id: m.id,
      matchId: m.id,
      otherUser: {
        id: otherId,
        name: otherUser?.name || 'VibeMatch User',
        verified: otherUser?.isVerified === true,
        avatar: otherUser?.photos[0] || otherUser?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&h=400&q=80',
      },
      lastMessage: lastMsg
        ? lastMsg.content
        : m.topic === 'Mutual like'
          ? 'You matched. Say hello!'
          : `Connected via Talk Now (${m.topic})`,
      // The raw timestamp, not a formatted clock string: the list shows
      // "2 min ago" for recent chats, and a formatted time cannot be parsed
      // back into a date (it was rendering as "Invalid Date").
      lastMessageTime: lastMsg ? lastMsg.createdAt : m.createdAt,
      updatedAt: lastMsg ? lastMsg.createdAt : m.createdAt,
    });
  }

  return res.json({
    success: true,
    data: conversations,
  });
});

/**
 * Start or resume a direct conversation over HTTP. The socket path created a
 * match inside the first send; without a socket the app needs an id to post to,
 * so this returns the existing active match or creates one. `createMatch` is
 * already idempotent for an active pair.
 */
router.post('/with/:userId', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const peerId = String(req.params.userId || '').trim();
  if (!peerId || peerId === req.user.id) {
    return res.status(400).json({ success: false, message: 'Pick someone else to chat with.' });
  }
  // A match made elsewhere (Talk Now, a mutual like) already grants the chat.
  const existing = await db.findActiveMatch(req.user.id, peerId);
  if (existing) return res.json({ success: true, data: { matchId: existing.id } });

  if (!(await db.canChatParticipants(req.user.id, peerId))) {
    return res.status(403).json({ success: false, message: 'This conversation is not available right now.' });
  }
  // No mutual like, no chat: the heart is a like now, not an open door.
  if (!(await db.hasMutualLike(req.user.id, peerId))) {
    return res.status(403).json({ success: false, message: 'You can chat once you have both liked each other.' });
  }
  const match = await db.createMatch(req.user.id, peerId, 'Mutual like');
  return res.json({ success: true, data: { matchId: match.id } });
});

router.get('/blocked-users', async (req: AuthenticatedRequest, res: Response) => {
  return res.json({ success: true, data: await db.getBlockedUsers(req.user!.id) });
});

router.put('/blocked-users/:userId', async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const peerId = String(req.params.userId);
  if (userId === peerId || !await db.findUserById(peerId)) {
    return res.status(404).json({ success: false, message: 'Profile unavailable' });
  }
  await db.blockUser(userId, peerId);
  return res.json({ success: true });
});

router.delete('/blocked-users/:userId', async (req: AuthenticatedRequest, res: Response) => {
  await db.unblockUser(req.user!.id, String(req.params.userId));
  return res.json({ success: true });
});

router.get('/:id/messages', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const matchId = req.params.id as string;
  if (!(await requirePeer(req, res))) return;
  const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query.limit), 10) || 50));

  // Polling: `?afterSeq=` returns only what arrived after the client's cursor,
  // oldest first. A serverless deployment has no socket to hold open, so this
  // is how a chat screen stays current.
  if (req.query.afterSeq !== undefined) {
    const afterSeq = Number.parseInt(String(req.query.afterSeq), 10);
    if (!Number.isFinite(afterSeq) || afterSeq < 0) {
      return res.status(400).json({ success: false, message: 'afterSeq must be a non-negative number.' });
    }
    const fresh = await db.getMessagesAfter(matchId, afterSeq, limit);
    const cursor = fresh.length ? Number(fresh[fresh.length - 1].seq) : afterSeq;
    return res.json({ success: true, data: fresh, cursor });
  }

  const messages = await db.getMessagesForMatch(matchId, limit);
  const cursor = messages.length ? Number(messages[messages.length - 1].seq) : 0;
  return res.json({ success: true, data: messages, cursor });
});

/**
 * Send a message over HTTP. The socket path stays for hosts that keep a
 * connection open; this is the path that works on Vercel.
 */
router.post('/:id/messages', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const matchId = req.params.id as string;
  const peerId = await requirePeer(req, res);
  if (!peerId) return;

  const recent = sends.add(req.user.id);
  if (recent.length > MAX_SENDS_PER_MINUTE) {
    res.set('Retry-After', '60');
    return res.status(429).json({ success: false, message: 'You are sending messages too quickly. Try again in a minute.' });
  }

  const { content, clientMessageId, replyToId, stickerId } = (req.body ?? {}) as {
    content?: unknown; clientMessageId?: unknown; replyToId?: unknown; stickerId?: unknown;
  };
  const sticker = typeof stickerId === 'string' && STICKER_ID.test(stickerId) ? stickerId : null;
  if (sticker === null && (typeof content !== 'string' || !content.trim() || content.length > 2000)) {
    return res.status(400).json({ success: false, message: 'Enter a message of up to 2,000 characters.' });
  }
  if (stickerId !== undefined && sticker === null) {
    return res.status(400).json({ success: false, message: 'That sticker is not one of ours.' });
  }
  if (clientMessageId !== undefined &&
      (typeof clientMessageId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(clientMessageId))) {
    return res.status(400).json({ success: false, message: 'Invalid client message reference.' });
  }

  // A reply may only quote a message from this same conversation, so a crafted
  // id cannot pull text out of someone else's chat.
  let replyTarget: string | null = null;
  if (replyToId !== undefined && replyToId !== null && replyToId !== '') {
    if (typeof replyToId !== 'string') {
      return res.status(400).json({ success: false, message: 'Invalid reply reference.' });
    }
    const quoted = await db.findMessageById(replyToId.trim());
    if (!quoted || quoted.matchId !== matchId) {
      return res.status(400).json({ success: false, message: 'That message is not part of this chat.' });
    }
    replyTarget = quoted.id;
  }

  // Only a message this call actually stored notifies: a retried send returns
  // the existing row and must not push twice.
  const before = await db.countMessages(matchId);
  const message = await db.createMessage(
    matchId,
    req.user.id,
    sticker ? 'Sticker' : (content as string).trim(),
    typeof clientMessageId === 'string' ? clientMessageId : undefined,
    replyTarget,
    sticker ? 'sticker' : 'text',
    sticker
  );
  const after = await db.countMessages(matchId);

  if (after > before) {
    const isFirstMessage = before === 0;
    const senderName = req.user.name?.trim() || 'Someone nearby';
    notifyPush(peerId, isFirstMessage ? 'newMatches' : 'newMessages', {
      title: isFirstMessage ? 'New match on VibeMatch' : senderName,
      body: isFirstMessage ? `${senderName} started a chat with you` : message.content.slice(0, 140),
      data: { type: 'chat', matchId },
    });
  }

  return res.status(201).json({ success: true, data: message });
});

/**
 * A picture in the conversation. The upload is re-encoded before it is stored:
 * a photo becomes a 1280px JPEG, an animated GIF stays animated at 480px, so a
 * message row holds a small, predictable amount of data.
 */
router.post('/:id/messages/media', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const matchId = req.params.id as string;
  const peerId = await requirePeer(req, res);
  if (!peerId) return;
  if (!req.is('multipart/form-data')) {
    return res.status(415).json({ success: false, message: 'Send the picture as a multipart upload.' });
  }
  const recent = sends.add(req.user.id);
  if (recent.length > MAX_SENDS_PER_MINUTE) {
    res.set('Retry-After', '60');
    return res.status(429).json({ success: false, message: 'You are sending too quickly. Try again in a minute.' });
  }

  try {
    await receiveOneImage(req, res);
  } catch (error) {
    if (res.headersSent) return;
    const tooLarge = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      success: false,
      message: tooLarge ? 'That picture is over 8 MB. Pick a smaller one.' : 'The picture upload was not valid.',
    });
  }
  const file = (req as Request & { file?: { buffer: Buffer; mimetype: string } }).file;
  if (!file?.buffer?.length) {
    return res.status(400).json({ success: false, message: 'No picture was uploaded.' });
  }

  let mimeType = 'image/jpeg';
  let stored: Buffer;
  try {
    const animated = file.mimetype === 'image/gif';
    const pipeline = sharp(file.buffer, { animated, failOn: 'error' });
    const meta = await pipeline.metadata();
    if (!meta.width || !meta.height) throw new Error('no dimensions');
    stored = animated
      ? await pipeline.resize(480, 480, { fit: 'inside', withoutEnlargement: true }).gif().toBuffer()
      : await pipeline.autoOrient().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    mimeType = animated ? 'image/gif' : 'image/jpeg';
  } catch {
    return res.status(400).json({ success: false, message: 'That file is not a picture we can read.' });
  }
  if (!stored.length || stored.length > MAX_STORED_BYTES) {
    return res.status(413).json({ success: false, message: 'That picture is still too large after shrinking. Try another.' });
  }

  const before = await db.countMessages(matchId);
  const message = await db.createMessage(
    matchId,
    req.user.id,
    'Photo',
    undefined,
    null,
    'image'
  );
  await db.saveMessageMedia(message.id, mimeType, stored);
  const after = await db.countMessages(matchId);
  if (after > before) {
    const senderName = req.user.name?.trim() || 'Someone nearby';
    notifyPush(peerId, before === 0 ? 'newMatches' : 'newMessages', {
      title: before === 0 ? 'New match on VibeMatch' : senderName,
      body: before === 0 ? `${senderName} started a chat with you` : `${senderName} sent a photo`,
      data: { type: 'chat', matchId },
    });
  }
  return res.status(201).json({ success: true, data: message });
});

/** The picture itself, readable only by the two people in the conversation. */
router.get('/:id/messages/:messageId/media', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const matchId = req.params.id as string;
  if (!(await requirePeer(req, res))) return;
  const messageId = String(req.params.messageId || '');
  const message = await db.findMessageById(messageId);
  if (!message || message.matchId !== matchId) {
    return res.status(404).json({ success: false, message: 'That picture is not in this chat.' });
  }
  const media = await db.readMessageMedia(messageId);
  if (!media) return res.status(404).json({ success: false, message: 'That picture is not available.' });
  res.set('Content-Type', media.mimeType);
  res.set('Cache-Control', 'private, max-age=86400');
  return res.send(media.bytes);
});

router.patch('/:id/end', async (req: AuthenticatedRequest, res: Response) => {
  const matchId = req.params.id as string;
  if (!(await requirePeer(req, res))) return;
  const ended = await db.endMatch(matchId);
  return res.json({ success: ended });
});

router.post('/:id/block', async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const matchId = req.params.id as string;
  const otherId = await requirePeer(req, res);
  if (!otherId) return;
  await db.blockUser(req.user.id, otherId);

  return res.json({ success: true, message: 'User blocked' });
});

export default router;
