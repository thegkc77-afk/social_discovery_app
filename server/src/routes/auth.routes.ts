import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { db, User } from '../db/store.js';
import { ENV } from '../config/env.js';
import { getOnboardingProgress } from '../services/onboarding.service.js';
import { authMiddleware, AuthenticatedRequest, generateToken } from '../middleware/auth.js';
import { isEmailConfigured, sendEmailOtp } from '../services/email.service.js';
import { verifyFirebaseIdToken } from '../services/firebase-token.js';
import { TERMS_VERSION } from '../content/legal.js';
import { WindowCounter } from '../lib/rateLimit.js';

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const RESEND_COOLDOWN_MS = 60_000;
const SEND_WINDOW_MS = 15 * 60_000;
const MAX_SUCCESS_SENDS_PER_WINDOW = 5;
const MAX_FAILED_SENDS_PER_WINDOW = 10;
const MAX_IP_REQUESTS_PER_HOUR = 30;
const VERIFY_WINDOW_MS = ENV.OTP_EXPIRY_MINUTES * 60_000;
const MAX_VERIFY_ATTEMPTS = 5;

// Bounded so a caller rotating email addresses or source addresses cannot grow
// the throttle state without limit.
const successSends = new WindowCounter(SEND_WINDOW_MS);
const failedSends = new WindowCounter(SEND_WINDOW_MS);
const ipSends = new WindowCounter(3600_000);
const verifyAttempts = new WindowCounter(VERIFY_WINDOW_MS);
const inFlightSends = new Set<string>();

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

function checkSendEligibility(email: string, ip: string): { allowed: boolean; retryAfterSeconds: number; reason?: string } {
  const now = Date.now();
  const ipHits = ipSends.hits(ip, now);
  if (ipHits.length >= MAX_IP_REQUESTS_PER_HOUR) {
    const retryAfterSeconds = Math.max(1, Math.ceil((ipHits[0] + 3600_000 - now) / 1000));
    return { allowed: false, retryAfterSeconds, reason: 'Too many requests from this network. Please wait before trying again.' };
  }

  const successHits = successSends.hits(email, now);
  if (successHits.length >= MAX_SUCCESS_SENDS_PER_WINDOW) {
    const retryAfterSeconds = Math.max(1, Math.ceil((successHits[0] + SEND_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSeconds, reason: `Maximum ${MAX_SUCCESS_SENDS_PER_WINDOW} codes reached. Wait before requesting another.` };
  }

  if (successHits.length > 0) {
    const elapsed = now - successHits[successHits.length - 1];
    if (elapsed < RESEND_COOLDOWN_MS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000));
      return { allowed: false, retryAfterSeconds, reason: `Please wait ${retryAfterSeconds}s before requesting another code.` };
    }
  }

  const failedHits = failedSends.hits(email, now);
  if (failedHits.length >= MAX_FAILED_SENDS_PER_WINDOW) {
    const retryAfterSeconds = Math.max(1, Math.ceil((failedHits[0] + SEND_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSeconds, reason: 'Email delivery failed repeatedly. Please wait a few minutes and try again.' };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

function sanitizeUser(user: User) {
  // The session version is server bookkeeping; the client never needs it.
  const { passwordHash, tokenVersion, ...safe } = user;
  return safe;
}

function termsState(user: User) {
  return {
    version: TERMS_VERSION,
    accepted: user.termsVersion === TERMS_VERSION,
    acceptedAt: user.termsAcceptedAt ?? null,
  };
}

// Step 1 of login/signup: email a 6-digit code via Nodemailer + Gmail SMTP.
const handleSendEmailOtp = async (req: any, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ success: false, message: 'Enter a valid email address' });
  }
  if (!isEmailConfigured()) {
    return res.status(503).json({ success: false, message: 'Email service is not configured on the server' });
  }

  if (inFlightSends.has(email)) {
    return res.status(429).json({
      success: false,
      message: 'An OTP request is already in progress. Please wait a moment.',
      retryAfter: 5,
      retryAfterSeconds: 5,
    });
  }

  const clientIp = req.ip || 'unknown';
  const eligibility = checkSendEligibility(email, clientIp);
  if (!eligibility.allowed) {
    res.setHeader('Retry-After', String(eligibility.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      message: eligibility.reason || 'Too many codes requested. Wait a moment and try again.',
      retryAfter: eligibility.retryAfterSeconds,
      retryAfterSeconds: eligibility.retryAfterSeconds,
    });
  }

  inFlightSends.add(email);
  try {
    ipSends.add(clientIp);

    const otpCode = crypto.randomInt(100000, 1000000).toString();
    await db.createOtp(email, otpCode, ENV.OTP_EXPIRY_MINUTES);

    const delivery = await sendEmailOtp(email, otpCode);
    if (!delivery.sent) {
      // Clean up unusable OTP record and do NOT activate the 60s successful-send cooldown
      await db.deleteOtp(email);
      failedSends.add(email);

      console.warn(`[Auth] Nodemailer OTP delivery failed: ${delivery.reason || 'unknown'}`);
      return res.status(502).json({
        success: false,
        message: 'Could not send verification email right now. Please try again shortly.',
      });
    }

    successSends.add(email);
    verifyAttempts.clear(email);

    const retryAfter = Math.ceil(RESEND_COOLDOWN_MS / 1000);
    const expiresIn = ENV.OTP_EXPIRY_MINUTES * 60;

    console.log('[Auth] Gmail SMTP accepted an OTP email');
    return res.json({
      success: true,
      message: 'Verification code sent successfully',
      expiresIn,
      retryAfter,
      cooldownSeconds: retryAfter,
      expiresInSeconds: expiresIn,
    });
  } finally {
    inFlightSends.delete(email);
  }
};

// Step 2: check the 6-digit code, invalidate it, and issue a JWT session token.
const handleVerifyEmailOtp = async (req: any, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
  const acceptedTerms = req.body?.acceptedTerms === true;
  if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ success: false, message: 'Valid email and 6-digit code required' });
  }

  const attempts = verifyAttempts.hits(email);
  if (attempts.length >= MAX_VERIFY_ATTEMPTS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((attempts[0] + VERIFY_WINDOW_MS - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      success: false,
      message: 'Too many incorrect attempts. Please request a new code.',
      retryAfter: retryAfterSeconds,
      retryAfterSeconds,
    });
  }

  // The code is checked first: answering the terms question before it would tell
  // a caller which addresses already have an account, because only an unknown
  // address gets TERMS_REQUIRED back for a code it made up.
  const verification = await db.verifyOtpDetailed(email, otp, MAX_VERIFY_ATTEMPTS);
  if (!verification.valid) {
    verifyAttempts.add(email);

    console.warn(`[Auth] Email OTP verification failed for ${maskEmail(email)} (${verification.reason})`);

    if (verification.reason === 'max_attempts') {
      return res.status(429).json({
        success: false,
        message: 'Too many incorrect attempts. Please request a new verification code.',
        retryAfter: 60,
        retryAfterSeconds: 60,
      });
    }
    if (verification.reason === 'expired') {
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired. Please request a new one.',
      });
    }
    return res.status(400).json({ success: false, message: 'Invalid or expired verification code' });
  }

  verifyAttempts.clear(email);

  const existingAccount = await db.findUserByEmail(email);
  if (!existingAccount && !acceptedTerms) {
    // The code was right but the box was not ticked. Issue the same code again
    // so the client can accept the terms and resubmit it unchanged.
    await db.createOtp(email, otp, ENV.OTP_EXPIRY_MINUTES);
    return res.status(400).json({
      success: false,
      code: 'TERMS_REQUIRED',
      message: 'Accept the Terms of Service and Privacy Policy to create an account.',
    });
  }

  let user = existingAccount;
  let isNewUser = false;
  if (!user) {
    isNewUser = true;
    const now = new Date().toISOString();
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    user = await db.createUser({
      id: uuidv4(),
      name: `Vibe_${email.split('@')[0].slice(0, 12)}`,
      email,
      phone: null,
      passwordHash,
      dateOfBirth: null,
      avatar: '',
      photos: [],
      interests: [],
      intents: [],
      isVerified: false,
      phoneVerified: false,
      twoFactorEnabled: false,
      accountStatus: 'active',
      createdAt: now,
      updatedAt: now,
    });
  }

  if (user.accountStatus !== 'active') {
    return res.status(403).json({ success: false, message: 'This account is not active' });
  }

  if (acceptedTerms && user.termsVersion !== TERMS_VERSION) {
    user = await db.acceptTerms(user.id, TERMS_VERSION) ?? user;
  }

  const onboarding = getOnboardingProgress(user);
  return res.json({
    success: true,
    token: generateToken(user.id, user.tokenVersion ?? 0),
    user: sanitizeUser(user),
    isNewUser,
    terms: termsState(user),
    profileComplete: onboarding.completed,
    onboarding,
  });
};


// Step 1 of Google sign-in: the client sends the Firebase ID token it received
// from Google. The token is verified here, so a caller cannot claim an email by
// sending one - only a token Google signed for this project is accepted.
const MAX_GOOGLE_ATTEMPTS_PER_HOUR = 30;
const googleAttempts = new WindowCounter(3600_000);

const handleGoogleSignIn = async (req: any, res: Response) => {
  const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
  const acceptedTerms = req.body?.acceptedTerms === true;
  if (!idToken || idToken.length > 4096) {
    return res.status(400).json({ success: false, message: 'Google sign-in token is required' });
  }

  const clientIp = req.ip || 'unknown';
  if (googleAttempts.hits(clientIp).length >= MAX_GOOGLE_ATTEMPTS_PER_HOUR) {
    const retryAfterSeconds = 600;
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      success: false,
      message: 'Too many sign-in attempts. Wait a few minutes and try again.',
      retryAfter: retryAfterSeconds,
      retryAfterSeconds,
    });
  }
  googleAttempts.add(clientIp);

  let identity: Awaited<ReturnType<typeof verifyFirebaseIdToken>>;
  try {
    identity = await verifyFirebaseIdToken(idToken);
  } catch (error) {
    // The reason stays in the server log; the client gets one generic answer so
    // a caller cannot probe which check failed.
    console.warn('[Auth] Google sign-in rejected:', error instanceof Error ? error.message : 'unknown error');
    return res.status(401).json({ success: false, message: 'Could not verify that Google account. Try signing in again.' });
  }

  let user = await db.findUserByEmail(identity.email);
  let isNewUser = false;

  if (!user) {
    if (!acceptedTerms) {
      return res.status(400).json({
        success: false,
        code: 'TERMS_REQUIRED',
        message: 'Accept the Terms of Service and Privacy Policy to create an account.',
      });
    }
    isNewUser = true;
    const now = new Date().toISOString();
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const displayName = (identity.name || '').trim().slice(0, 40) || `Vibe_${identity.email.split('@')[0].slice(0, 12)}`;
    user = await db.createUser({
      id: uuidv4(),
      name: displayName,
      email: identity.email,
      phone: null,
      passwordHash,
      dateOfBirth: null,
      avatar: identity.picture || '',
      photos: [],
      interests: [],
      intents: [],
      isVerified: false,
      phoneVerified: false,
      twoFactorEnabled: false,
      accountStatus: 'active',
      createdAt: now,
      updatedAt: now,
    });
  }

  if (user.accountStatus !== 'active') {
    return res.status(403).json({ success: false, message: 'This account is not active' });
  }

  if (acceptedTerms && user.termsVersion !== TERMS_VERSION) {
    user = await db.acceptTerms(user.id, TERMS_VERSION) ?? user;
  }

  const onboarding = getOnboardingProgress(user);
  console.log('[Auth] Google sign-in accepted');
  return res.json({
    success: true,
    token: generateToken(user.id, user.tokenVersion ?? 0),
    user: sanitizeUser(user),
    isNewUser,
    provider: identity.provider,
    terms: termsState(user),
    profileComplete: onboarding.completed,
    onboarding,
  });
};

router.post('/send-email-otp', handleSendEmailOtp);
router.post('/email/send', handleSendEmailOtp);
router.post('/verify-email-otp', handleVerifyEmailOtp);
router.post('/google', handleGoogleSignIn);
router.post('/email/verify', handleVerifyEmailOtp);

// Phone/password sign-in paths are closed.
const closed = (_req: any, res: Response) =>
  res.status(410).json({ success: false, message: 'This sign-in method is not available. Use email login.' });
router.post('/otp/send', closed);
router.post('/otp/verify', closed);
router.post('/signup', closed);
router.post('/login', closed);
router.post('/2fa/verify', closed);
router.post('/2fa/enable', closed);
router.post('/2fa/disable', closed);

router.get('/2fa/status', authMiddleware, async (_req: AuthenticatedRequest, res: Response) =>
  res.json({ success: true, twoFactorEnabled: false, phone: null, phoneMasked: null })
);

/**
 * Signing out has to mean something on the server, not just on the phone that
 * pressed the button. Bumping the session version kills every token issued
 * before this call, on every device; the caller's own token dies too, which is
 * exactly what a sign-out is.
 */
router.post('/logout', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  const tokenVersion = await db.bumpTokenVersion(req.user.id);
  if (tokenVersion === null) return res.status(404).json({ success: false, message: 'Account not found' });
  return res.json({ success: true, tokenVersion });
});

router.get('/me', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Not authenticated' });
  const fresh = await db.findUserById(req.user.id);
  const user = fresh || req.user;
  const onboarding = getOnboardingProgress(user);
  return res.json({
    success: true,
    user: sanitizeUser(user),
    terms: termsState(user),
    profileComplete: onboarding.completed,
    onboarding,
  });
});

export default router;
