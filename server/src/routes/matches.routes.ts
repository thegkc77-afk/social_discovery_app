import { Router, Response } from 'express';
import { db } from '../db/store.js';
import { notifyUser } from '../socket/index.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { notifyPush } from '../services/push.service.js';
import { WindowCounter } from '../lib/rateLimit.js';

const router = Router();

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
      lastMessageTime: lastMsg
        ? new Date(lastMsg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Just now',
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

  const { content, clientMessageId } = (req.body ?? {}) as { content?: unknown; clientMessageId?: unknown };
  if (typeof content !== 'string' || !content.trim() || content.length > 2000) {
    return res.status(400).json({ success: false, message: 'Enter a message of up to 2,000 characters.' });
  }
  if (clientMessageId !== undefined &&
      (typeof clientMessageId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(clientMessageId))) {
    return res.status(400).json({ success: false, message: 'Invalid client message reference.' });
  }

  // Only a message this call actually stored notifies: a retried send returns
  // the existing row and must not push twice.
  const before = await db.countMessages(matchId);
  const message = await db.createMessage(
    matchId,
    req.user.id,
    content.trim(),
    typeof clientMessageId === 'string' ? clientMessageId : undefined
  );
  const after = await db.countMessages(matchId);

  if (after > before) {
    const isFirstMessage = before === 0;
    const senderName = req.user.name?.trim() || 'Someone nearby';
    notifyPush(peerId, isFirstMessage ? 'newMatches' : 'newMessages', {
      title: isFirstMessage ? 'New match on VibeMatch' : senderName,
      body: isFirstMessage ? `${senderName} started a chat with you` : content.trim().slice(0, 140),
      data: { type: 'chat', matchId },
    });
  }

  return res.status(201).json({ success: true, data: message });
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
