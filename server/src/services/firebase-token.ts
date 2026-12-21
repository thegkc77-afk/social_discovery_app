import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { ENV } from '../config/env.js';

/**
 * Verifies a Firebase ID token from the client's Google sign-in.
 *
 * The client only ever hands over the token; nothing it says about the user is
 * trusted. The signature is checked against Google's published certificates for
 * the project, and the audience, issuer and lifetime are all checked here, so a
 * token minted for another project or an expired one is refused.
 */

export interface FirebaseIdentity {
  uid: string;
  email: string;
  name?: string;
  picture?: string;
  provider: string;
}

export class FirebaseTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FirebaseTokenError';
  }
}

type KeyProvider = (kid: string) => Promise<string | null>;

const DEFAULT_CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CERT_TIMEOUT_MS = 5000;
const MAX_TOKEN_AGE_SECONDS = 3600;
const CLOCK_SKEW_SECONDS = 60;

let cachedKeys: { keys: Record<string, string>; expiresAt: number } | null = null;

async function fetchGoogleCertificates(): Promise<Record<string, string>> {
  if (cachedKeys && cachedKeys.expiresAt > Date.now()) return cachedKeys.keys;

  const url = ENV.FIREBASE_CERT_URL || DEFAULT_CERT_URL;
  const res = await fetch(url, { signal: AbortSignal.timeout(CERT_TIMEOUT_MS) });
  if (!res.ok) throw new FirebaseTokenError('Could not load Firebase signing certificates');

  const keys = (await res.json()) as Record<string, string>;
  if (!keys || typeof keys !== 'object' || !Object.keys(keys).length) {
    throw new FirebaseTokenError('Firebase signing certificates were empty');
  }
  const maxAge = Number(/max-age=(\d+)/i.exec(res.headers.get('cache-control') || '')?.[1] ?? 300);
  cachedKeys = { keys, expiresAt: Date.now() + Math.max(60, maxAge) * 1000 };
  return keys;
}

function decodeSegment(segment: string): Record<string, any> {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

export async function verifyFirebaseIdToken(
  token: string,
  options: { projectId?: string; keyProvider?: KeyProvider } = {}
): Promise<FirebaseIdentity> {
  const projectId = options.projectId || ENV.FIREBASE_PROJECT_ID;
  if (!projectId) throw new FirebaseTokenError('Firebase project is not configured');

  const parts = token.split('.');
  if (parts.length !== 3) throw new FirebaseTokenError('Token is malformed');
  const [headerSegment, payloadSegment, signatureSegment] = parts;

  let header: Record<string, any>;
  let payload: Record<string, any>;
  try {
    header = decodeSegment(headerSegment);
    payload = decodeSegment(payloadSegment);
  } catch {
    throw new FirebaseTokenError('Token is malformed');
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string') {
    throw new FirebaseTokenError('Token uses an unsupported algorithm');
  }

  const keyProvider: KeyProvider = options.keyProvider || (async (kid) => (await fetchGoogleCertificates())[kid] ?? null);
  const certificate = await keyProvider(header.kid);
  if (!certificate) throw new FirebaseTokenError('Token was signed with an unknown key');

  const validSignature = verifySignature(
    'RSA-SHA256',
    Buffer.from(`${headerSegment}.${payloadSegment}`),
    createPublicKey(certificate),
    Buffer.from(signatureSegment, 'base64url')
  );
  if (!validSignature) throw new FirebaseTokenError('Token signature does not match');

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_SECONDS < now) {
    throw new FirebaseTokenError('Token has expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat - CLOCK_SKEW_SECONDS > now) {
    throw new FirebaseTokenError('Token was issued in the future');
  }
  if (now - payload.iat > MAX_TOKEN_AGE_SECONDS + CLOCK_SKEW_SECONDS) {
    throw new FirebaseTokenError('Token is too old');
  }
  if (payload.aud !== projectId) throw new FirebaseTokenError('Token belongs to another project');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new FirebaseTokenError('Token was issued for another service');
  }

  const uid = typeof payload.sub === 'string' ? payload.sub : '';
  if (!uid || uid.length > 128) throw new FirebaseTokenError('Token has no subject');
  if (payload.email_verified !== true) throw new FirebaseTokenError('Google account email is not verified');

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !email.includes('@')) {
    throw new FirebaseTokenError('Token has no email address');
  }

  const firebase = (payload.firebase ?? {}) as Record<string, unknown>;
  return {
    uid,
    email,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
    provider: typeof firebase.sign_in_provider === 'string' ? firebase.sign_in_provider : 'google.com',
  };
}
