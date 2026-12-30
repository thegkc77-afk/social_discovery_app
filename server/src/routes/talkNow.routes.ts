import { Router, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/store.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { notifyTalkMatch } from '../socket/index.js';
import { notifyPush } from '../services/push.service.js';
import { getAge, isAdult } from '../services/eligibility.js';
import { distanceKm, freshCoordinates, privateDistanceLabel } from '../services/geo.js';

const router = Router();

router.post('/join', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });

  const userId = req.user.id;
  const { topic = 'General' } = req.body ?? {};
  if (typeof topic !== 'string' || topic.trim().length > 60) {
    return res.status(400).json({ success: false, message: 'Select a valid Talk Now topic.' });
  }
  // The General pool is stored as "General". The label has been called both
  // "General Interests" and "General Talk", so both normalise to it; otherwise
  // the same pool splits into three that never see each other.
  const GENERAL_TOPIC_LABELS = ['General Interests', 'General Talk', 'General'];
  const trimmedTopic = topic.trim();
  const sanitizedTopic = GENERAL_TOPIC_LABELS.includes(trimmedTopic) ? 'General' : trimmedTopic || 'General';
  if (!isAdult(req.user.dateOfBirth) || !req.user.profileVisible) {
    return res.status(403).json({ success: false, message: 'Finish your eligible profile and make it visible to find new matches.' });
  }
  const coordinates = freshCoordinates(req.user.location);
  if (!coordinates) {
    return res.status(422).json({ success: false, code: 'LOCATION_REQUIRED', message: 'Set or refresh your location to find nearby matches.' });
  }

  await db.expireTalkNowSessions();
  const matchResult = await db.findTalkNowMatch(userId, sanitizedTopic);

  if (matchResult) {
    const candidate = matchResult.candidate;
    const match = await db.createMatch(userId, candidate.id, sanitizedTopic);
    const userProfile = await db.findUserById(userId);
    const candidateProfile = candidate;
    const distance = privateDistanceLabel(matchResult.distance);
    await db.cancelTalkNowSession(userId);

    if (matchResult.candidateSessionId) {
      await db.markTalkNowSessionMatched(matchResult.candidateSessionId, match.id);
    }

    notifyTalkMatch(candidate.id, {
      matchId: match.id,
      userId: req.user.id,
      name: userProfile?.name || 'Vibe Partner',
      avatar: userProfile?.photos?.[0] || userProfile?.avatar || '',
      topic: sanitizedTopic,
      distance,
      verified: Boolean(userProfile?.isVerified),
    });

    await db.addNotification({
      userId: candidate.id,
      type: 'talk_now',
      actorId: req.user.id,
      matchId: match.id,
      topic: sanitizedTopic,
    });

    notifyPush(candidate.id, 'talkNow', {
      title: 'Talk Now match',
      body: `${userProfile?.name || 'Someone nearby'} is free to talk about ${sanitizedTopic}`,
      data: { type: 'talk-now', matchId: match.id },
    });

    return res.json({
      success: true,
      matched: true,
      match: {
        matchId: match.id,
        userId: candidate.id,
        name: candidateProfile?.name || 'Vibe Partner',
        avatar: candidateProfile?.photos?.[0] || candidateProfile?.avatar || '',
        topic: sanitizedTopic,
        age: getAge(candidateProfile.dateOfBirth),
        distance,
        verified: Boolean(candidateProfile.isVerified),
      },
    });
  }

  const availableTopics = await db.getAvailableTalkNowTopics(userId);

  const session = await db.createTalkNowSession({
    id: uuidv4(),
    userId,
    topic: sanitizedTopic,
    status: 'searching',
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    startedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  });

  return res.json({
    success: true,
    matched: false,
    data: { id: session.id, expiresAt: session.expiresAt, topic: sanitizedTopic, availableTopics },
    message: 'Searching for nearby vibe matches...',
  });
});

router.delete('/leave', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const cancelled = await db.cancelTalkNowSession(req.user.id);
  return res.json({ success: true, cancelled });
});

/**
 * What the waiting screen polls. A socket is not attached on Vercel, so this is
 * how a waiting user finds out that somebody joined their topic, and how the
 * screen knows the 15 minutes ran out instead of spinning forever.
 */
router.get('/status', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const userId = req.user.id;
  await db.expireTalkNowSessions();

  const unseen = await db.getUnseenTalkNowMatch(userId);
  if (unseen) {
    const match = await db.findMatchById(unseen.matchId);
    const peerId = match ? (match.userAId === userId ? match.userBId : match.userAId) : '';
    const peer = peerId ? await db.findUserById(peerId) : undefined;
    const origin = freshCoordinates(req.user.location);
    const peerCoordinates = freshCoordinates(peer?.location);
    const distance = origin && peerCoordinates ? privateDistanceLabel(distanceKm(origin, peerCoordinates)) : '';
    return res.json({
      success: true,
      data: {
        searching: false,
        matched: {
          sessionId: unseen.sessionId,
          matchId: unseen.matchId,
          userId: peerId,
          name: peer?.name || 'Vibe Match Partner',
          avatar: peer?.photos?.[0] || peer?.avatar || '',
          topic: unseen.topic,
          verified: peer?.isVerified === true,
          distance,
        },
      },
    });
  }

  const active = await db.getActiveSession(userId);
  return res.json({
    success: true,
    data: active
      ? { searching: true, session: { id: active.id, topic: active.topic, expiresAt: active.expiresAt } }
      : { searching: false, matched: null },
  });
});

/** The matched screen has been shown; do not open it again on the next poll. */
router.post('/ack', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const acknowledged = await db.acknowledgeTalkNowMatch(req.user.id);
  return res.json({ success: true, data: { acknowledged } });
});

export default router;
