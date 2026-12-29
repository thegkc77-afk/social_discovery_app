import { Router, Response } from 'express';
import { db } from '../db/store.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { normalizeIntent } from '../services/intents.js';
import { getAge, isAdult } from '../services/eligibility.js';
import { DEFAULT_RADIUS, distanceKm, freshCoordinates, privateDistanceLabel } from '../services/geo.js';

const router = Router();

router.get('/discovery', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const viewer = req.user;
  if (!viewer) return res.status(401).json({ success: false });
  if (!isAdult(viewer.dateOfBirth)) return res.status(403).json({ success: false, message: 'Complete your eligible profile first.' });
  const origin = freshCoordinates(viewer.location);
  if (!origin) return res.json({ success: true, data: [], locationRequired: true });

  const intent = normalizeIntent(req.query.intent);
  const mood = typeof req.query.mood === 'string' ? req.query.mood.trim().toLowerCase() : '';
  if ((req.query.intent !== undefined && !intent) ||
      (req.query.mood !== undefined && (!mood || mood.length > 60))) {
    return res.status(400).json({ success: false, message: 'Choose a valid intent or Talk Now mood.' });
  }
  const requestedLimit = Number(req.query.limit ?? 30);
  const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 100) : 30;
  const radius = viewer.discoveryRadiusKm ?? DEFAULT_RADIUS;
  // One bounded page of candidates, hydrated in bulk, with Talk Now topics read
  // in a single query: the work per request no longer grows with the user table.
  const candidates = await db.getActiveUsersForDiscovery(viewer.id);
  const activeTopics = await db.getActiveTalkNowTopics(candidates.map((user) => user.id));
  // Which of these people this viewer already liked, so a card can show it.
  const likedIds = await db.getLikedUserIds(viewer.id, candidates.map((user) => user.id));
  const nearby = candidates.flatMap((user) => {
    const coordinates = freshCoordinates(user.location);
    if (!coordinates) return [];
    const distance = distanceKm(origin, coordinates);
    if (distance > Math.min(radius, user.discoveryRadiusKm ?? DEFAULT_RADIUS)) return [];
    return [{user, distance, activeMood: activeTopics.get(user.id) ?? null}];
  }).sort((a, b) => a.distance - b.distance);
  const availableMoods = [...new Set(nearby.flatMap(({ activeMood }) => activeMood ? [activeMood] : []))].sort();
  const filtered = nearby.filter(({ user, activeMood }) =>
    (!intent || user.intents.includes(intent)) && (!mood || activeMood?.toLowerCase() === mood)).slice(0, limit);

  return res.json({
    success: true,
    locationRequired: false,
    availableMoods,
    data: filtered.map(({user: u, distance, activeMood}) => ({
      id: u.id,
      name: u.name,
      age: getAge(u.dateOfBirth),
      avatar: u.photos[0] || u.avatar || '',
      detailImage: u.photos[1] || u.photos[0] || u.avatar || '',
      distance: privateDistanceLabel(distance),
      // The saved location label ("Home, Kankarbagh") is only ever shown to its
      // owner; nearby people get the coarse distance band instead.
      location: '',
      online: false,
      vibes: u.interests,
      intent: u.intents[0] ?? '',
      connectionIntents: u.intents,
      mood: activeMood,
      bio: u.bio || '',
      likes: 0,
      commentsCount: 0,
      hasLiked: likedIds.has(u.id),
      liked: likedIds.has(u.id),
      verificationStatus: u.isVerified ? 'verified' : 'not_started',
      verified: u.isVerified,
      isAvailable: Boolean(activeMood),
      messages: [],
    })),
  });
});
/**
 * One profile, for the like list and the Like back screen. Only a signed-in
 * adult who could see this person in Explore gets the profile, and a block in
 * either direction hides it.
 */
router.get('/:userId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const viewer = req.user;
  if (!viewer) return res.status(401).json({ success: false });
  if (!isAdult(viewer.dateOfBirth)) return res.status(403).json({ success: false, message: 'Complete your eligible profile first.' });

  const targetId = String(req.params.userId || '').trim();
  if (!targetId) return res.status(400).json({ success: false, message: 'Choose a profile.' });
  if (targetId === viewer.id) return res.status(400).json({ success: false, message: 'This is your own profile.' });

  const target = await db.findUserById(targetId);
  if (!target || target.accountStatus !== 'active' || !target.profileVisible) {
    return res.status(404).json({ success: false, message: 'That profile is no longer available.' });
  }
  if (await db.hasBlockBetween(viewer.id, targetId)) {
    return res.status(403).json({ success: false, message: 'That profile is not available.' });
  }

  const origin = freshCoordinates(viewer.location);
  const coordinates = freshCoordinates(target.location);
  const distance = origin && coordinates ? distanceKm(origin, coordinates) : null;
  const [liked, likedYou, match, prompts, tags] = await Promise.all([
    db.hasLiked(viewer.id, targetId),
    db.hasLiked(targetId, viewer.id),
    db.findActiveMatch(viewer.id, targetId),
    db.getPrompts(targetId),
    db.getProfileTags(targetId),
  ]);
  // The same list the owner sees on their own profile: the onboarding
  // interests plus the hobbies and gaming interests from Settings.
  const vibes = [...new Set([...target.interests, ...tags.hobbies, ...tags.gaming])];

  return res.json({
    success: true,
    data: {
      id: target.id,
      name: target.name,
      age: getAge(target.dateOfBirth),
      avatar: target.photos[0] || target.avatar || '',
      photos: target.photos,
      detailImage: target.photos[1] || target.photos[0] || target.avatar || '',
      distance: distance === null ? '' : privateDistanceLabel(distance),
      bio: target.bio || '',
      vibes,
      prompts,
      intent: target.intents[0] ?? '',
      connectionIntents: target.intents,
      verified: target.isVerified === true,
      verificationStatus: target.isVerified ? 'verified' : 'not_started',
      liked,
      likedYou,
      matchId: match?.id ?? null,
      topic: match?.topic ?? null,
    },
  });
});

export default router;
