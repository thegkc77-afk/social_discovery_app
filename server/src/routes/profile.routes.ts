import crypto from 'crypto';
import { Router, Response } from 'express';
import { db } from '../db/store.js';
import { ENV } from '../config/env.js';
import { isEmailConfigured, sendEmailOtp } from '../services/email.service.js';
import { WindowCounter } from '../lib/rateLimit.js';
import { getOnboardingProgress, markOnboardingComplete } from '../services/onboarding.service.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';

import profilePhotoRoutes from './profilePhotos.routes.js';
import { normalizeIntent } from '../services/intents.js';
import { getAge } from '../services/eligibility.js';
import { DEFAULT_RADIUS, DISCOVERY_RADII, parseCoordinates } from '../services/geo.js';

const router = Router();
router.use('/photos', profilePhotoRoutes);
const preferences = (user: { profileVisible?: boolean; discoveryRadiusKm?: number; activeStatus?: boolean }) => ({
  profileVisible: user.profileVisible !== false,
  discoveryRadiusKm: user.discoveryRadiusKm ?? DEFAULT_RADIUS,
  activeStatus: user.activeStatus !== false,
});

// Shared validation for the free-text chip lists the Settings screens save.
function readStringList(value: unknown, limit: number, maxLength = 48): string[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const cleaned: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > maxLength) return null;
    cleaned.push(trimmed);
  }
  if (new Set(cleaned.map((item) => item.toLowerCase())).size !== cleaned.length) return null;
  return cleaned;
}

router.get('/preferences', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  return res.json({ success: true, data: preferences(req.user) });
});

router.put('/preferences', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const { profileVisible, discoveryRadiusKm, activeStatus } = req.body ?? {};
  if ((profileVisible === undefined && discoveryRadiusKm === undefined && activeStatus === undefined) ||
      (profileVisible !== undefined && typeof profileVisible !== 'boolean') ||
      (activeStatus !== undefined && typeof activeStatus !== 'boolean') ||
      (discoveryRadiusKm !== undefined && !DISCOVERY_RADII.some((value) => value === discoveryRadiusKm))) {
    return res.status(400).json({ success: false, message: 'Provide a valid profile visibility, active status or discovery distance.' });
  }
  const user = await db.setDiscoveryPreferences(req.user.id, profileVisible, discoveryRadiusKm);
  if (!user) return res.status(404).json({ success: false, message: 'Profile was not found.' });
  if (activeStatus !== undefined) await db.setActiveStatus(req.user.id, activeStatus);
  const fresh = await db.findUserById(req.user.id);
  return res.json({ success: true, data: preferences(fresh ?? user) });
});

router.get('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });

  const fresh = await db.findUserById(req.user.id);
  if (!fresh) return res.status(404).json({ success: false, message: 'User not found' });

  const { passwordHash, ...safe } = fresh;
  return res.json({
    success: true,
    data: safe,
  });
});

router.put('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });

  const { name, dateOfBirth, gender, bio, occupation, education, relationshipGoal } = req.body ?? {};
  if (name !== undefined && (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 60)) {
    return res.status(400).json({ success: false, message: 'Enter a name between 2 and 60 characters.' });
  }
  // These fields are shown to other people and stored per profile, so each one
  // has to be a string of bounded length.
  for (const [field, value, limit] of [
    ['bio', bio, 500],
    ['occupation', occupation, 80],
    ['education', education, 80],
    ['relationshipGoal', relationshipGoal, 80],
  ] as const) {
    if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > limit)) {
      return res.status(400).json({ success: false, message: `Keep ${field} under ${limit} characters.` });
    }
  }
  if (gender !== undefined && !['Man', 'Woman', 'Non-binary', 'Prefer not to say'].includes(gender)) {
    return res.status(400).json({ success: false, message: 'Choose a valid gender option.' });
  }
  if (dateOfBirth !== undefined) {
    const age = getAge(dateOfBirth);
    if (age === null) return res.status(400).json({ success: false, message: 'Enter a valid date of birth.' });
    if (age < 18) return res.status(403).json({ success: false, message: 'You must be at least 18 to join VibeMatch.' });
  }
  const updated = await db.updateUser(req.user.id, {
    ...(name && { name: name.trim() }),
    ...(dateOfBirth && { dateOfBirth }),
    ...(gender && { gender }),
    ...(bio !== undefined && { bio }),
    ...(occupation !== undefined && { occupation }),
    ...(education !== undefined && { education }),
    ...(relationshipGoal !== undefined && { relationshipGoal }),
  });

  if (!updated) return res.status(404).json({ success: false, message: 'User not found' });

  const { passwordHash, ...safe } = updated;
  return res.json({ success: true, data: safe });
});

router.put('/location', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const { locationName, latitude, longitude, source = 'manual' } = req.body ?? {};
  const coordinates = parseCoordinates(latitude, longitude);
  if (!coordinates || typeof locationName !== 'string' || !locationName.trim() || locationName.trim().length > 100 ||
      (source !== 'gps' && source !== 'manual')) {
    return res.status(400).json({ success: false, message: 'Provide a valid location and coordinates.' });
  }
  await db.setUserLocation(req.user.id, locationName.trim(), coordinates.latitude, coordinates.longitude, source);
  const updated = await db.findUserById(req.user.id);
  return res.json({ success: true, data: updated?.location });
});

router.delete('/location', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  await db.clearUserLocation(req.user.id);
  return res.json({ success: true });
});

router.put('/interests', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const { interests } = req.body ?? {};
  if (!Array.isArray(interests) || interests.length < 3 || interests.length > 25 ||
      interests.some((value: unknown) => typeof value !== 'string' || !value.trim() || value.trim().length > 64)) {
    return res.status(400).json({ success: false, message: 'Choose 3 to 25 valid interests.' });
  }
  const normalized: string[] = interests.map((value: string) => value.trim());
  if (new Set(normalized.map(value => value.toLowerCase())).size !== normalized.length) {
    return res.status(400).json({ success: false, message: 'Choose distinct interests.' });
  }
  await db.setUserInterests(req.user.id, normalized);
  const updated = await db.findUserById(req.user.id);
  return res.json({ success: true, data: updated?.interests || [] });
});

router.put('/intent', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const { intents } = req.body ?? {};
  if (!Array.isArray(intents) || !intents.length || intents.length > 7) {
    return res.status(400).json({ success: false, message: 'Choose one or more supported connection intents.' });
  }
  const normalized = intents.map(normalizeIntent);
  if (normalized.some((intent) => !intent)) {
    return res.status(400).json({ success: false, message: 'An unsupported connection intent was selected.' });
  }
  await db.setUserIntents(req.user.id, [...new Set(normalized.filter((intent): intent is string => Boolean(intent)))]);
  const updated = await db.findUserById(req.user.id);
  return res.json({ success: true, data: updated?.intents || [] });
});

router.post('/verify', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  // A request from a signed-in client is not an identity/liveness result.
  // No biometric uploads are accepted while a trusted provider is unavailable.
  return res.status(503).json({
    success: false,
    code: 'VERIFICATION_UNAVAILABLE',
    status: 'UNVERIFIED',
    verified: false,
    message: 'Face verification is unavailable. You can continue without a verified badge.',
  });
});

router.get('/verification-status', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const fresh = await db.findUserById(req.user.id);
  if (!fresh) return res.status(404).json({ success: false });
  const status = fresh.verificationStatus || 'unverified';
  return res.json({
    success: true,
    available: false,
    status: status.toUpperCase(),
    verified: status === 'verified',
    message: 'New face verification is currently unavailable.',
  });
});

router.get('/completion', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  return res.json({ success: true, ...getOnboardingProgress(req.user) });
});

router.post('/onboarding/complete', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const progress = await markOnboardingComplete(req.user.id);
  if (!progress) return res.status(404).json({ success: false, message: 'User not found' });
  if (!progress.completed) {
    return res.status(409).json({ success: false, message: 'Save the remaining onboarding steps first.', ...progress });
  }
  return res.json({ success: true, ...progress });
});


// --- Settings: matching preferences ------------------------------------

router.get('/matching-preferences', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  return res.json({ success: true, data: await db.getMatchingPreferences(req.user.id) });
});

router.put('/matching-preferences', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const body = req.body ?? {};
  const patch: Record<string, unknown> = {};

  if (body.interestedIn !== undefined) {
    const list = readStringList(body.interestedIn, 4, 20);
    if (!list) return res.status(400).json({ success: false, message: 'Choose who you are interested in.' });
    patch.interestedIn = list;
  }
  if (body.relationshipIntent !== undefined) {
    const list = readStringList(body.relationshipIntent, 7, 40);
    if (!list) return res.status(400).json({ success: false, message: 'Choose a valid relationship intent.' });
    patch.relationshipIntent = list;
  }
  for (const field of ['preferredInterests', 'preferredHobbies'] as const) {
    if (body[field] !== undefined) {
      const list = readStringList(body[field], 25, 64);
      if (!list) return res.status(400).json({ success: false, message: 'Choose valid preferences.' });
      patch[field] = list;
    }
  }
  for (const field of ['minAge', 'maxAge'] as const) {
    if (body[field] !== undefined) {
      const value = Number(body[field]);
      if (!Number.isInteger(value) || value < 18 || value > 100) {
        return res.status(400).json({ success: false, message: 'Age range must be between 18 and 100.' });
      }
      patch[field] = value;
    }
  }
  if (patch.minAge !== undefined && patch.maxAge !== undefined && (patch.minAge as number) > (patch.maxAge as number)) {
    return res.status(400).json({ success: false, message: 'Minimum age cannot be above the maximum age.' });
  }
  if (!Object.keys(patch).length) {
    return res.status(400).json({ success: false, message: 'Nothing to update.' });
  }
  return res.json({ success: true, data: await db.setMatchingPreferences(req.user.id, patch as any) });
});

// --- Settings: dating preferences --------------------------------------

router.get('/dating-preferences', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  return res.json({ success: true, data: await db.getDatingPreferences(req.user.id) });
});

router.put('/dating-preferences', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const body = req.body ?? {};
  const fields = ['relationshipGoals', 'datingIntentions', 'connectionType', 'communicationPreferences', 'lifestylePreferences'] as const;
  const patch: Record<string, string[]> = {};
  for (const field of fields) {
    if (body[field] === undefined) continue;
    const list = readStringList(body[field], 10, 48);
    if (!list) return res.status(400).json({ success: false, message: 'Choose valid dating preferences.' });
    patch[field] = list;
  }
  if (!Object.keys(patch).length) {
    return res.status(400).json({ success: false, message: 'Nothing to update.' });
  }
  return res.json({ success: true, data: await db.setDatingPreferences(req.user.id, patch as any) });
});

// --- Settings: hobbies and gaming interests ----------------------------

router.get('/tags', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  return res.json({ success: true, data: await db.getProfileTags(req.user.id) });
});

router.put('/tags', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const body = req.body ?? {};
  let tags = await db.getProfileTags(req.user.id);
  if (body.hobbies !== undefined) {
    const list = readStringList(body.hobbies, 20, 40);
    if (!list) return res.status(400).json({ success: false, message: 'Choose valid hobbies.' });
    tags = await db.setProfileTags(req.user.id, 'hobby', list);
  }
  if (body.gaming !== undefined) {
    const list = readStringList(body.gaming, 20, 40);
    if (!list) return res.status(400).json({ success: false, message: 'Choose valid gaming interests.' });
    tags = await db.setProfileTags(req.user.id, 'gaming', list);
  }
  return res.json({ success: true, data: tags });
});

// --- Settings: profile prompts -----------------------------------------

router.get('/prompts', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  return res.json({ success: true, data: await db.getPrompts(req.user.id) });
});

router.put('/prompts', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false });
  const prompts = req.body?.prompts;
  if (!Array.isArray(prompts) || prompts.length > 3) {
    return res.status(400).json({ success: false, message: 'Save up to three prompts.' });
  }
  const cleaned: { promptKey: string; answer: string }[] = [];
  for (const entry of prompts) {
    const promptKey = typeof entry?.promptKey === 'string' ? entry.promptKey.trim() : '';
    const answer = typeof entry?.answer === 'string' ? entry.answer.trim() : '';
    if (!promptKey || promptKey.length > 60) {
      return res.status(400).json({ success: false, message: 'Choose a valid prompt.' });
    }
    if (answer.length > 300) {
      return res.status(400).json({ success: false, message: 'Keep prompt answers under 300 characters.' });
    }
    if (!answer) continue;
    cleaned.push({ promptKey, answer });
  }
  return res.json({ success: true, data: await db.setPrompts(req.user.id, cleaned) });
});

// A deletion has to be deliberate: a typed confirmation plus a fresh code sent
// to the account's own email, so a borrowed phone or a stray tap cannot delete
// someone's account.
const deletionOtpSends = new WindowCounter(3600_000);
const DELETION_OTP_MAX_PER_HOUR = 5;

router.post('/account/otp', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const email = (req.user.email || '').trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ success: false, message: 'This account has no email address to verify with.' });
  }
  if (!isEmailConfigured()) {
    return res.status(503).json({ success: false, message: 'Email service is not configured on the server.' });
  }
  if (deletionOtpSends.hits(req.user.id).length >= DELETION_OTP_MAX_PER_HOUR) {
    return res.status(429).json({ success: false, message: 'Too many codes requested. Try again in an hour.' });
  }
  deletionOtpSends.add(req.user.id);

  const code = crypto.randomInt(100000, 1000000).toString();
  await db.createOtp(email, code, ENV.OTP_EXPIRY_MINUTES);
  const delivery = await sendEmailOtp(email, code);
  if (!delivery.sent) {
    await db.deleteOtp(email);
    return res.status(502).json({ success: false, message: 'Could not send the verification email. Try again shortly.' });
  }
  return res.json({ success: true, message: 'Verification code sent', expiresInMinutes: ENV.OTP_EXPIRY_MINUTES });
});

router.delete('/account', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const confirmation = typeof req.body?.confirm === 'string' ? req.body.confirm.trim().toUpperCase() : '';
  if (confirmation !== 'DELETE') {
    return res.status(400).json({
      success: false,
      code: 'CONFIRMATION_REQUIRED',
      message: 'Type DELETE to confirm that you want to delete your account.',
    });
  }
  const email = (req.user.email || '').trim().toLowerCase();
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
  if (!email) {
    return res.status(400).json({ success: false, message: 'This account has no email address to verify with.' });
  }
  if (!/^\d{6}$/.test(otp)) {
    return res.status(400).json({ success: false, code: 'OTP_REQUIRED', message: 'Enter the 6-digit code we emailed you.' });
  }
  const verification = await db.verifyOtpDetailed(email, otp, 5);
  if (!verification.valid) {
    const message = verification.reason === 'expired'
      ? 'That code has expired. Request a new one.'
      : verification.reason === 'max_attempts'
        ? 'Too many incorrect codes. Request a new one.'
        : 'That code is not correct.';
    return res.status(400).json({ success: false, code: 'OTP_INVALID', message });
  }

  const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
  const deleted = await db.deleteAccount(req.user.id, reason);
  if (!deleted) return res.status(404).json({ success: false, message: 'Account not found' });
  console.info('[Account] Account and its data deleted on user request');
  // The session token stops working on its own: every request re-reads the user
  // row, which no longer exists, so all issued tokens are dead the moment it is gone.
  return res.json({ success: true, deleted: true });
});

export default router;
