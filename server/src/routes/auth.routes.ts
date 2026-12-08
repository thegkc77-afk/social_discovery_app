import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { db, User } from '../db/store.js';
import { authMiddleware, AuthenticatedRequest, generateToken } from '../middleware/auth.js';
import { supabaseAuth } from '../db/supabase.js';

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Simple in-memory rate limit: 1 send per 30s and 5 per hour per email, 20 per hour per IP.
const sendLog = new Map<string, number[]>();
function allowed(key: string, perHour: number, minGapMs: number): boolean {
  const now = Date.now();
  const recent = (sendLog.get(key) || []).filter((t) => now - t < 3600_000);
  if (recent.length >= perHour) return false;
  if (recent.length && now - recent[recent.length - 1] < minGapMs) return false;
  recent.push(now);
  sendLog.set(key, recent);
  return true;
}

function sanitizeUser(user: User) {
  const { passwordHash, ...safe } = user;
  return safe;
}

function profileComplete(user: User): boolean {
  return Boolean(user.name && !user.name.startsWith('Vibe_') && user.dateOfBirth);
}

// Step 1 of login/signup: email a 6-digit code (Supabase Auth). Creates the account on first use.
router.post('/email/send', async (req, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ success: false, message: 'Enter a valid email address' });
  }
  if (!supabaseAuth) {
    return res.status(503).json({ success: false, message: 'Login is not available right now' });
  }
  if (!allowed(`e:${email}`, 5, 30_000) || !allowed(`ip:${req.ip}`, 20, 0)) {
    return res.status(429).json({ success: false, message: 'Too many codes requested. Wait a moment and try again.' });
  }

  const { error } = await supabaseAuth.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) {
    console.warn('[Auth] signInWithOtp failed:', error.message);
    const rateLimited = error.status === 429 || /rate limit|too many/i.test(error.message);
    return res.status(rateLimited ? 429 : 502).json({
      success: false,
      message: rateLimited ? 'Too many emails sent. Please wait a few minutes.' : 'Could not send the code. Try again.',
    });
  }
  return res.json({ success: true, message: 'Code sent to your email' });
});

// Step 2: check the code, then hand back the app session token.
router.post('/email/verify', async (req, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
  if (!EMAIL_RE.test(email) || !/^\d{6,8}$/.test(otp)) {
    return res.status(400).json({ success: false, message: 'Email and 6-digit code required' });
  }
  if (!supabaseAuth) {
    return res.status(503).json({ success: false, message: 'Login is not available right now' });
  }
  if (!allowed(`v:${email}`, 10, 0)) {
    return res.status(429).json({ success: false, message: 'Too many attempts. Request a new code later.' });
  }

  const { data, error } = await supabaseAuth.auth.verifyOtp({ email, token: otp, type: 'email' });
  const authUser = data?.user;
  if (error || !authUser) {
    return res.status(400).json({ success: false, message: 'Invalid or expired code' });
  }

  let user = db.findUserById(authUser.id);
  let isNewUser = false;
  if (!user) {
    const legacy = db.findUserByEmail(email);
    if (legacy) {
      return res.status(409).json({
        success: false,
        message: 'This email belongs to an older test account. Use a different email.',
      });
    }
    isNewUser = true;
    const now = new Date().toISOString();
    // No usable password exists for OTP accounts: random hash nobody knows.
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    user = await db.createUser({
      id: authUser.id,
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

  return res.json({
    success: true,
    token: generateToken(user.id),
    user: sanitizeUser(user),
    isNewUser,
    profileComplete: profileComplete(user),
  });
});

// Phone/password sign-in paths are closed. Phone OTP returns later once an SMS provider exists.
const closed = (_req: any, res: Response) =>
  res.status(410).json({ success: false, message: 'This sign-in method is not available. Use email login.' });
router.post('/otp/send', closed);
router.post('/otp/verify', closed);
router.post('/signup', closed);
router.post('/login', closed);
router.post('/2fa/verify', closed);
router.post('/2fa/enable', closed);
router.post('/2fa/disable', closed);

router.get('/2fa/status', authMiddleware, (_req: AuthenticatedRequest, res: Response) =>
  res.json({ success: true, twoFactorEnabled: false, phone: null, phoneMasked: null })
);

router.get('/me', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Not authenticated' });
  const fresh = db.findUserById(req.user.id);
  return res.json({ success: true, user: sanitizeUser(fresh || req.user) });
});

export default router;
