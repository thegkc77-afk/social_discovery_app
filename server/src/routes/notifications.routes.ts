import { Router, Response } from 'express';
import { db } from '../db/store.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();

const EXPO_TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,}\]:?$/;

function readBoolean(value: unknown): boolean | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') return null;
  return value;
}

router.post('/token', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const { token, platform } = (req.body ?? {}) as { token?: unknown; platform?: unknown };
  if (typeof token !== 'string' || !EXPO_TOKEN.test(token.trim()) || token.length > 200) {
    return res.status(400).json({ success: false, message: 'A valid Expo push token is required.' });
  }
  await db.addPushToken(req.user!.id, token.trim(), typeof platform === 'string' ? platform : '');
  return res.json({ success: true });
});

router.delete('/token', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const { token } = (req.body ?? {}) as { token?: unknown };
  if (typeof token === 'string' && token.trim()) await db.removePushToken(req.user!.id, token.trim());
  return res.json({ success: true });
});

router.get('/prefs', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  return res.json({ success: true, data: await db.getNotificationPrefs(req.user!.id) });
});

router.put('/prefs', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as { newMatches?: unknown; newMessages?: unknown; talkNow?: unknown };
  const newMatches = readBoolean(body.newMatches);
  const newMessages = readBoolean(body.newMessages);
  const talkNow = readBoolean(body.talkNow);
  if (newMatches === null || newMessages === null || talkNow === null ||
      (newMatches === undefined && newMessages === undefined && talkNow === undefined)) {
    return res.status(400).json({ success: false, message: 'Provide at least one notification setting as true or false.' });
  }
  const saved = await db.setNotificationPrefs(req.user!.id, {
    ...(newMatches !== undefined ? { newMatches } : {}),
    ...(newMessages !== undefined ? { newMessages } : {}),
    ...(talkNow !== undefined ? { talkNow } : {}),
  });
  return res.json({ success: true, data: saved });
});

/**
 * The header heart list: who liked you, matches, and Talk Now matches. Push is
 * a separate channel; this is what the app shows while it is open.
 */
router.get('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const [data, unreadCount] = await Promise.all([
    db.listNotifications(userId, Number(req.query.limit ?? 50)),
    db.countUnreadNotifications(userId),
  ]);
  return res.json({ success: true, data, unreadCount });
});

router.get('/unread-count', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  return res.json({ success: true, data: { count: await db.countUnreadNotifications(req.user!.id) } });
});

router.post('/read', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const { ids } = (req.body ?? {}) as { ids?: unknown };
  if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))) {
    return res.status(400).json({ success: false, message: 'Send the notification ids to mark read.' });
  }
  const marked = await db.markNotificationsRead(req.user!.id, ids as string[] | undefined);
  return res.json({ success: true, data: { marked, unreadCount: await db.countUnreadNotifications(req.user!.id) } });
});

export default router;
