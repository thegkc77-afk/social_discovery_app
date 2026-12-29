import { Router, Response } from 'express';
import { db } from '../db/store.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { getAge, isAdult } from '../services/eligibility.js';
import { getOnboardingProgress } from '../services/onboarding-progress.js';
import { DEFAULT_RADIUS, distanceKm, freshCoordinates, privateDistanceLabel } from '../services/geo.js';
import { notifyPush } from '../services/push.service.js';
import { WindowCounter } from '../lib/rateLimit.js';

const router = Router();
router.use(authMiddleware);

// A new like notifies its target, and a like that is removed and sent again
// notifies again, so one account's like traffic needs a ceiling. Likes and
// unlikes share one budget: 60 actions a minute is far above browsing pace and
// still bounds how many people one account can ping in an hour.
const likeActions = new WindowCounter(60_000, 20_000);
const MAX_LIKE_ACTIONS_PER_MINUTE = 60;

/** Count this call against the account's like budget; true when it is over. */
function likeLimitExceeded(req: AuthenticatedRequest, res: Response): boolean {
  if (likeActions.add(req.user!.id).length <= MAX_LIKE_ACTIONS_PER_MINUTE) return false;
  res.set('Retry-After', '60');
  res.status(429).json({ success: false, message: 'You are liking too quickly. Try again in a minute.' });
  return true;
}

/** A person a like may be sent to: active, visible, finished onboarding, adult. */
async function reachableUser(userId: string) {
  const user = await db.findUserById(userId);
  if (!user || user.accountStatus !== 'active' || !user.profileVisible) return undefined;
  if (!getOnboardingProgress(user).completed || !isAdult(user.dateOfBirth)) return undefined;
  return user;
}

router.post('/:userId', async (req: AuthenticatedRequest, res: Response) => {
  const viewer = req.user;
  if (!viewer) return res.status(401).json({ success: false, message: 'Authentication required' });
  if (likeLimitExceeded(req, res)) return;

  const targetId = String(req.params.userId || '').trim();
  if (!targetId || targetId === viewer.id) {
    return res.status(400).json({ success: false, message: 'Pick someone else to like.' });
  }
  const target = await reachableUser(targetId);
  if (!target) return res.status(404).json({ success: false, message: 'That profile is no longer available.' });
  if (await db.hasBlockBetween(viewer.id, targetId)) {
    return res.status(403).json({ success: false, message: 'You cannot like this person.' });
  }

  const result = await db.createLike(viewer.id, targetId);

  if (result.mutual && result.matchId) {
    // Both sides hear about a match. A like that completed the pair is not also
    // announced as a one-way like: the match is the stronger, correct message.
    await db.addNotification({ userId: targetId, type: 'match', actorId: viewer.id, matchId: result.matchId });
    await db.addNotification({ userId: viewer.id, type: 'match', actorId: targetId, matchId: result.matchId });
    notifyPush(targetId, 'newMatches', {
      title: "It's a match!",
      body: `You and ${viewer.name?.trim() || 'someone nearby'} liked each other`,
      data: { type: 'match', matchId: result.matchId, userId: viewer.id },
    });
    notifyPush(viewer.id, 'newMatches', {
      title: "It's a match!",
      body: `You and ${target.name?.trim() || 'someone nearby'} liked each other`,
      data: { type: 'match', matchId: result.matchId, userId: targetId },
    });
    return res.json({
      success: true,
      data: {
        liked: true,
        matched: true,
        matchId: result.matchId,
        matchedUser: { id: target.id, name: target.name, avatar: target.photos[0] || target.avatar || '' },
      },
    });
  }

  if (result.created) {
    await db.addNotification({ userId: targetId, type: 'like', actorId: viewer.id });
    notifyPush(targetId, 'newMatches', {
      title: 'Someone liked you',
      body: `${viewer.name?.trim() || 'Someone nearby'} liked your profile. Tap to see who.`,
      data: { type: 'like', userId: viewer.id },
    });
  }

  return res.json({ success: true, data: { liked: true, matched: false } });
});

router.delete('/:userId', async (req: AuthenticatedRequest, res: Response) => {
  const viewer = req.user;
  if (!viewer) return res.status(401).json({ success: false, message: 'Authentication required' });
  if (likeLimitExceeded(req, res)) return;
  const targetId = String(req.params.userId || '').trim();
  if (!targetId || targetId === viewer.id) {
    return res.status(400).json({ success: false, message: 'Pick someone else.' });
  }
  const removed = await db.removeLike(viewer.id, targetId);
  return res.json({ success: true, data: { liked: false, removed } });
});

/**
 * People who liked the viewer, with enough profile to decide on a like back.
 * Blocked pairs and profiles that went private or inactive drop out here, the
 * same rules Explore uses.
 */
router.get('/incoming', async (req: AuthenticatedRequest, res: Response) => {
  const viewer = req.user;
  if (!viewer) return res.status(401).json({ success: false, message: 'Authentication required' });

  const incoming = await db.getIncomingLikes(viewer.id, Number(req.query.limit ?? 50));
  const origin = freshCoordinates(viewer.location);
  const radius = viewer.discoveryRadiusKm ?? DEFAULT_RADIUS;

  const data = [];
  for (const entry of incoming) {
    const liker = await db.findUserById(entry.userId);
    if (!liker) continue;
    const coordinates = freshCoordinates(liker.location);
    const distance = origin && coordinates ? distanceKm(origin, coordinates) : null;
    if (distance !== null && distance > Math.max(radius, liker.discoveryRadiusKm ?? DEFAULT_RADIUS)) continue;
    data.push({
      id: liker.id,
      name: liker.name,
      age: getAge(liker.dateOfBirth),
      avatar: liker.photos[0] || liker.avatar || '',
      detailImage: liker.photos[1] || liker.photos[0] || liker.avatar || '',
      distance: distance === null ? '' : privateDistanceLabel(distance),
      bio: liker.bio || '',
      vibes: liker.interests,
      connectionIntents: liker.intents,
      verified: liker.isVerified === true,
      verificationStatus: liker.isVerified ? 'verified' : 'not_started',
      likedAt: entry.createdAt,
      likedBack: entry.likedBack,
    });
  }

  return res.json({ success: true, data });
});

export default router;
