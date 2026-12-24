import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ENV } from '../config/env.js';
import { db, User } from '../db/store.js';

export interface AuthenticatedRequest extends Request {
  user?: User;
}

export async function resolveUserFromToken(token: string): Promise<User | null> {
  let payload: { userId?: string; is2FA?: boolean };
  try {
    payload = jwt.verify(token, ENV.JWT_SECRET, { algorithms: ['HS256'] }) as { userId?: string; is2FA?: boolean };
  } catch {
    // A bad or expired token is the caller's problem: 401.
    return null;
  }
  if (!payload.userId || payload.is2FA) return null;
  // The lookup runs outside the try so a database failure surfaces as a 500
  // instead of masquerading as an invalid session.
  const user = await db.findUserById(payload.userId);
  return user && user.accountStatus === 'active' ? user : null;
}

export async function getOptionalAuthUser(req: Request): Promise<User | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return resolveUserFromToken(header.split(' ')[1]);
}

export async function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }

  try {
    const user = await resolveUserFromToken(header.split(' ')[1]);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

export async function verifySocketToken(token: string): Promise<User | null> {
  return resolveUserFromToken(token);
}

export function generateToken(userId: string): string {
  return jwt.sign({ userId }, ENV.JWT_SECRET, { expiresIn: '30d' });
}

export function generate2FATempToken(userId: string): string {
  return jwt.sign({ userId, is2FA: true }, ENV.JWT_SECRET, { expiresIn: '10m' });
}

export function verify2FATempToken(token: string): { userId: string } | null {
  try {
    const payload = jwt.verify(token, ENV.JWT_SECRET, { algorithms: ['HS256'] }) as { userId: string; is2FA?: boolean };
    if (!payload || !payload.is2FA || !payload.userId) return null;
    return { userId: payload.userId };
  } catch {
    return null;
  }
}

