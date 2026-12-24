import { Router, Response } from 'express';
import { db } from '../db/store.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { managedPhotoId } from '../db/profilePhotoRefs.js';

const router = Router();

const MAX_CAPTION_LENGTH = 500;
const MAX_MEDIA_URL_LENGTH = 2_048;
const POST_ID_PATTERN = /^post_[A-Za-z0-9_]{1,64}$/;

// A post's image is fetched by every viewer's device, so only a photo this API
// stores or an https URL is accepted. Anything else (data:, file:, http: on a
// network the poster controls, credentials in the URL) is refused.
function isAllowedMediaUrl(value: string): boolean {
  if (value.length > MAX_MEDIA_URL_LENGTH) return false;
  if (managedPhotoId(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

router.get('/feed', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id;
  const posts = await db.getFeed(currentUserId);
  return res.json({
    success: true,
    data: { posts },
  });
});

router.post('/posts', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const { caption, mediaUrl } = req.body ?? {};

  if (typeof mediaUrl !== 'string' || !isAllowedMediaUrl(mediaUrl.trim())) {
    return res.status(400).json({ success: false, message: 'Add a photo this app hosts, or an https image link.' });
  }
  if (caption !== undefined && caption !== null &&
      (typeof caption !== 'string' || caption.length > MAX_CAPTION_LENGTH)) {
    return res.status(400).json({ success: false, message: `Keep the caption under ${MAX_CAPTION_LENGTH} characters.` });
  }

  const postId = await db.createPost(req.user.id, (caption ?? '').trim(), mediaUrl.trim());
  return res.json({ success: true, postId });
});

router.post('/posts/:id/like', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const postId = String(req.params.id);
  if (!POST_ID_PATTERN.test(postId) || !await db.postExists(postId)) {
    return res.status(404).json({ success: false, message: 'That post is no longer available.' });
  }
  const liked = await db.toggleLike(postId, req.user.id);
  return res.json({ success: true, liked });
});

router.get('/stories', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const stories = await db.getStories(req.user?.id);
  return res.json({
    success: true,
    data: stories,
  });
});

export default router;

