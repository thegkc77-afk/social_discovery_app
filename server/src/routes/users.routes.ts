import { Router, Response } from 'express';
import { db } from '../db/store.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { normalizeIntent } from '../services/intents.js';
import { getAge, isAdult } from '../services/eligibility.js';
import { DEFAULT_RADIUS, distanceKm, freshCoordinates, parseCoordinates, privateDistanceLabel, type Coordinates } from '../services/geo.js';
import { WindowCounter } from '../lib/rateLimit.js';

const router = Router();

const SEARCHES_PER_MINUTE = 20;
const MAX_SEARCH_LENGTH = 60;
const SEARCH_RESULTS = 30;
const searches = new WindowCounter(60_000, 5_000);

/**
 * The card Explore renders, built in one place so a search result and a
 * discovery card cannot drift apart.
 */
function discoverCard(
  user: {
    id: string; name: string; dateOfBirth?: string | null;
    photos: string[]; avatar?: string; interests: string[]; intents: string[];
    bio?: string; isVerified?: boolean;
  },
  options: { distance: number | null; liked: boolean; activeMood?: string | null },
) {
  return {
    id: user.id,
    name: user.name,
    age: getAge(user.dateOfBirth),
    avatar: user.photos[0] || user.avatar || '',
    detailImage: user.photos[1] || user.photos[0] || user.avatar || '',
    distance: options.distance === null ? '' : privateDistanceLabel(options.distance),
    // The saved location label ("Home, Kankarbagh") is only ever shown to its
    // owner; other people get the coarse distance band instead.
    location: '',
    online: false,
    vibes: user.interests,
    intent: user.intents[0] ?? '',
    connectionIntents: user.intents,
    mood: options.activeMood ?? null,
    bio: user.bio || '',
    likes: 0,
    commentsCount: 0,
    hasLiked: options.liked,
    liked: options.liked,
    verificationStatus: user.isVerified ? 'verified' : 'not_started',
    verified: Boolean(user.isVerified),
    isAvailable: Boolean(options.activeMood),
    messages: [],
  };
}

/**
 * Search people by name or by one of their interests. Visibility matches
 * discovery: only a signed-in adult sees anyone, and private, incomplete,
 * inactive or blocked profiles never appear. Distance does not narrow it, so a
 * name search is not silently empty because the person lives one city over.
 */
router.get('/search', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const viewer = req.user;
  if (!viewer) return res.status(401).json({ success: false });
  if (!isAdult(viewer.dateOfBirth)) return res.status(403).json({ success: false, message: 'Complete your eligible profile first.' });

  const raw = typeof req.query.q === 'string' ? req.query.q : '';
  const query = raw.trim().replace(/\s+/g, ' ');
  if (query.length < 2) return res.json({ success: true, query, data: [] });
  if (query.length > MAX_SEARCH_LENGTH) {
    return res.status(400).json({ success: false, message: `Search with up to ${MAX_SEARCH_LENGTH} characters.` });
  }

  const hits = searches.add(viewer.id);
  if (hits.length > SEARCHES_PER_MINUTE) {
    const retryAfterSeconds = Math.max(1, Math.ceil((hits[0] + 60_000 - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({ success: false, message: 'Too many searches. Wait a moment and try again.', retryAfterSeconds });
  }

  const matches = await db.searchUsers(viewer.id, query, SEARCH_RESULTS);
  const likedIds = await db.getLikedUserIds(viewer.id, matches.map((user) => user.id));
  const origin = freshCoordinates(viewer.location);

  return res.json({
    success: true,
    query,
    data: matches.map((user) => {
      const coordinates = freshCoordinates(user.location);
      return discoverCard(user, {
        distance: origin && coordinates ? distanceKm(origin, coordinates) : null,
        liked: likedIds.has(user.id),
      });
    }),
  });
});

/** Optional `lat`/`lon` on the query: the phone's current fix, if it sent one. */
function liveOrigin(query: Record<string, unknown>): Coordinates | null {
  if (typeof query.lat !== 'string' || typeof query.lon !== 'string') return null;
  return parseCoordinates(Number(query.lat), Number(query.lon));
}

router.get('/discovery', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const viewer = req.user;
  if (!viewer) return res.status(401).json({ success: false });
  if (!isAdult(viewer.dateOfBirth)) return res.status(403).json({ success: false, message: 'Complete your eligible profile first.' });
  // The phone's own fix wins over the saved profile coordinate: the saved one
  // may have been set months ago in a different city, which is how a distance
  // ends up describing a place the person left. The profile coordinate stays as
  // the fallback for a request that carries no fix.
  const origin = liveOrigin(req.query as Record<string, unknown>) ?? freshCoordinates(viewer.location);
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
    data: filtered.map(({user: u, distance, activeMood}) => discoverCard(u, {
      distance,
      liked: likedIds.has(u.id),
      activeMood,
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
