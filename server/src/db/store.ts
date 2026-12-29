import { isProfilePhotoRef } from './profilePhotoRefs.js';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import { ENV } from '../config/env.js';
import { all, one, run, tx, type Queryable } from './pg.js';
import { getAge } from '../services/eligibility.js';
import { getOnboardingProgress } from '../services/onboarding-progress.js';
import { DISCOVERY_INTENTS, normalizeIntent } from '../services/intents.js';
import { DEFAULT_RADIUS, distanceKm, freshCoordinates, type LocationSource } from '../services/geo.js';

function hashOtpCode(target: string, otp: string): string {
  return crypto.createHash('sha256').update(`${target.trim().toLowerCase()}:${otp.trim()}`).digest('hex');
}

export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'failed';

export interface User {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  passwordHash: string;
  dateOfBirth?: string | null;
  gender?: string;
  bio?: string;
  occupation?: string;
  education?: string;
  relationshipGoal?: string;
  avatar?: string;
  photos: string[];
  interests: string[];
  intents: string[];
  isVerified: boolean;
  verificationStatus?: VerificationStatus;
  onboardingFinishedAt?: string | null;
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
  phoneVerified?: boolean;
  twoFactorEnabled?: boolean;
  /** Incremented to invalidate every token issued before the change. */
  tokenVersion?: number;
  accountStatus: 'active' | 'suspended' | 'deleted';
  profileVisible?: boolean;
  discoveryRadiusKm?: number;
  activeStatus?: boolean;
  location?: {
    name: string;
    latitude?: number;
    longitude?: number;
    source?: LocationSource;
    updatedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface MatchingPreferences {
  interestedIn: string[];
  minAge: number;
  maxAge: number;
  relationshipIntent: string[];
  preferredInterests: string[];
  preferredHobbies: string[];
}

export interface DatingPreferences {
  relationshipGoals: string[];
  datingIntentions: string[];
  connectionType: string[];
  communicationPreferences: string[];
  lifestylePreferences: string[];
}

export interface ProfileTags {
  hobbies: string[];
  gaming: string[];
}

export interface ProfilePrompt {
  promptKey: string;
  answer: string;
}

export interface TalkNowSession {
  id: string;
  userId: string;
  topic: string;
  status: 'searching' | 'matched' | 'cancelled' | 'expired';
  latitude?: number;
  longitude?: number;
  startedAt: string;
  expiresAt: string;
  matchedAt?: string;
}

export interface Match {
  id: string;
  userAId: string;
  userBId: string;
  topic: string;
  status: 'active' | 'ended';
  createdAt: string;
}

export interface Message {
  id: string;
  matchId: string;
  senderId: string;
  content: string;
  createdAt: string;
  clientMessageId?: string;
  deliveredAt?: string;
  /** Monotonic per-database cursor used for polling new messages. */
  seq?: number;
  /** The message this one replies to, if any. */
  replyToId?: string;
  /** The quoted message, resolved on read so a reply survives a reload. */
  replyTo?: { id: string; senderId: string; content: string } | null;
  /** What the message is: words, a picture, or a sticker. */
  kind?: 'text' | 'image' | 'sticker';
  stickerId?: string;
  /** Present on image messages: the path the picture is served from. */
  mediaUrl?: string;
}

export interface FeedPost {
  id: string;
  userId: string;
  caption?: string;
  visibility: string;
  createdAt: string;
  media: { id: string; url: string; position: number }[];
  user: {
    id: string;
    name: string;
    age: number;
    avatar: string;
    bio?: string;
    verificationStatus?: string;
    isVerified?: boolean;
  };
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
}

// Upper bound on profiles hydrated for one discovery request.
const DISCOVERY_CANDIDATE_LIMIT = 500;

// Upper bound on push devices per account: every chat message fans out to all of them.
const MAX_PUSH_TOKENS_PER_USER = 10;

const DEFAULT_INTERESTS = [
  { id: 'gaming', name: 'Gaming' },
  { id: 'dancing', name: 'Dancing' },
  { id: 'music', name: 'Music' },
  { id: 'movies', name: 'Movies' },
  { id: 'photography', name: 'Photography' },
  { id: 'books', name: 'Books' },
  { id: 'traveling', name: 'Traveling' },
  { id: 'gym_fitness', name: 'Gym & Fitness' },
];

const placeholders = (count: number) => Array.from({ length: count }, () => '?').join(', ');

class DatabaseStore {
  public getInterests() {
    return DEFAULT_INTERESTS;
  }

  public getIntents() {
    return DISCOVERY_INTENTS;
  }

  public async createOtp(target: string, otp: string, expiryMinutes = ENV.OTP_EXPIRY_MINUTES): Promise<{ id: string; expiresAt: string }> {
    const cleanTarget = target.trim().toLowerCase();
    const id = uuidv4();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiryMinutes * 60 * 1000).toISOString();
    const otpHash = hashOtpCode(cleanTarget, otp);

    await run('DELETE FROM otps WHERE phone = ?', [cleanTarget]);
    await run(
      'INSERT INTO otps (id, phone, otp, expires_at, verified, attempts, created_at) VALUES (?, ?, ?, ?, 0, 0, ?)',
      [id, cleanTarget, otpHash, expiresAt, now.toISOString()]
    );

    return { id, expiresAt };
  }

  public async deleteOtp(target: string): Promise<void> {
    const cleanTarget = target.trim().toLowerCase();
    await run('DELETE FROM otps WHERE phone = ?', [cleanTarget]);
  }

  public async verifyOtpDetailed(
    target: string,
    inputOtp: string,
    maxAttempts = 5
  ): Promise<{ valid: boolean; reason?: 'not_found' | 'expired' | 'max_attempts' | 'invalid' }> {
    const cleanTarget = target.trim().toLowerCase();
    const row = await one<any>(
      'SELECT * FROM otps WHERE phone = ? AND verified = 0 ORDER BY created_at DESC LIMIT 1',
      [cleanTarget]
    );

    if (!row) return { valid: false, reason: 'not_found' };

    if (new Date(row.expires_at).getTime() < Date.now()) {
      await run('DELETE FROM otps WHERE id = ?', [row.id]);
      return { valid: false, reason: 'expired' };
    }

    const attempts = Number(row.attempts || 0);
    if (attempts >= maxAttempts) {
      return { valid: false, reason: 'max_attempts' };
    }

    const expectedHash = hashOtpCode(cleanTarget, inputOtp);
    const matches =
      String(row.otp).length === expectedHash.length &&
      crypto.timingSafeEqual(Buffer.from(row.otp, 'utf8'), Buffer.from(expectedHash, 'utf8'));

    if (!matches) {
      await run('UPDATE otps SET attempts = COALESCE(attempts, 0) + 1 WHERE id = ?', [row.id]);
      if (attempts + 1 >= maxAttempts) {
        return { valid: false, reason: 'max_attempts' };
      }
      return { valid: false, reason: 'invalid' };
    }

    await run('UPDATE otps SET verified = 1 WHERE id = ?', [row.id]);
    return { valid: true };
  }

  public async createUser(user: User): Promise<User> {
    await run(
      `INSERT INTO users (
        id, name, email, phone, password_hash, date_of_birth, gender, bio,
        occupation, education, relationship_goal, avatar, is_verified, account_status,
        two_factor_enabled, phone_verified, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id,
        user.name,
        user.email || null,
        user.phone || null,
        user.passwordHash,
        user.dateOfBirth || null,
        user.gender || '',
        user.bio || '',
        user.occupation || '',
        user.education || '',
        user.relationshipGoal || '',
        user.avatar || '',
        0,
        user.accountStatus || 'active',
        user.twoFactorEnabled ? 1 : 0,
        user.phoneVerified ? 1 : 0,
        user.createdAt,
        user.updatedAt,
      ]
    );

    if (user.photos && user.photos.length > 0) {
      await this.setUserPhotos(user.id, user.photos);
    }
    if (user.interests && user.interests.length > 0) {
      await this.setUserInterests(user.id, user.interests);
    }
    if (user.intents && user.intents.length > 0) {
      await this.setUserIntents(user.id, user.intents);
    }
    if (user.location) {
      await this.setUserLocation(user.id, user.location.name, user.location.latitude, user.location.longitude);
    }

    return user;
  }

  /**
   * Invalidates every token issued for this account so far. The next sign-in
   * gets a token carrying the new version; everything older stops working on
   * the next request, on every device.
   */
  public async bumpTokenVersion(id: string): Promise<number | null> {
    const row = await one<{ token_version: number }>(
      'UPDATE users SET token_version = COALESCE(token_version, 0) + 1, updated_at = ? WHERE id = ? RETURNING token_version',
      [new Date().toISOString(), id]
    );
    return row ? Number(row.token_version) : null;
  }

  public async findUserById(id: string): Promise<User | undefined> {
    const row = await one<any>('SELECT * FROM users WHERE id = ?', [id]);
    if (!row) return undefined;
    return this.hydrateUser(row);
  }

  public async findUserByEmail(email: string): Promise<User | undefined> {
    const row = await one<any>('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', [email]);
    if (!row) return undefined;
    return this.hydrateUser(row);
  }

  private async hydrateUser(row: any): Promise<User> {
    // One statement instead of five. Every authenticated request hydrates a
    // user at least once, so on a serverless host these round trips were the
    // largest fixed cost of opening a screen. Each part is an index lookup.
    const detail = await one<any>(
      `SELECT
         COALESCE((SELECT array_agg(p.url ORDER BY p.display_order ASC) FROM profile_photos p WHERE p.user_id = u.id), '{}') AS photo_urls,
         COALESCE((SELECT array_agg(i.interest) FROM user_interests i WHERE i.user_id = u.id), '{}') AS interest_list,
         COALESCE((SELECT array_agg(t.intent) FROM user_intents t WHERE t.user_id = u.id), '{}') AS intent_list,
         l.name AS location_name,
         l.latitude AS location_latitude,
         l.longitude AS location_longitude,
         l.source AS location_source,
         l.updated_at AS location_updated_at
       FROM users u
       LEFT JOIN user_locations l ON l.user_id = u.id
       WHERE u.id = ?`,
      [row.id]
    );

    const photos = ((detail?.photo_urls ?? []) as string[]).filter(isProfilePhotoRef);
    const interests = (detail?.interest_list ?? []) as string[];
    const intents = ((detail?.intent_list ?? []) as string[])
      .map((intent) => normalizeIntent(intent))
      .filter((intent): intent is string => Boolean(intent));
    const loc = detail && detail.location_name !== null && detail.location_name !== undefined
      ? {
          name: detail.location_name,
          latitude: detail.location_latitude,
          longitude: detail.location_longitude,
          source: detail.location_source,
          updated_at: detail.location_updated_at,
        }
      : null;

    return this.mapUserRow(row, photos, interests, intents, loc);
  }

  private mapUserRow(row: any, photos: string[], interests: string[], intents: string[], loc: any): User {
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      passwordHash: row.password_hash,
      dateOfBirth: row.date_of_birth,
      gender: row.gender,
      bio: row.bio,
      occupation: row.occupation,
      education: row.education,
      relationshipGoal: row.relationship_goal,
      avatar: photos[0] || (isProfilePhotoRef(row.avatar) ? row.avatar : ''),
      photos,
      interests,
      intents,
      verificationStatus: row.verification_status as VerificationStatus,
      isVerified: row.verification_status === 'verified',
      onboardingFinishedAt: row.onboarding_finished_at ?? null,
      termsVersion: row.terms_version ?? null,
      termsAcceptedAt: row.terms_accepted_at ?? null,
      phoneVerified: Boolean(row.phone_verified),
      twoFactorEnabled: Boolean(row.two_factor_enabled),
      tokenVersion: Number(row.token_version ?? 0),
      accountStatus: row.account_status,
      profileVisible: Boolean(row.profile_visible),
      discoveryRadiusKm: row.discovery_radius_km,
      activeStatus: row.active_status === undefined || row.active_status === null ? true : Number(row.active_status) !== 0,
      location: loc
        ? {
            name: loc.name,
            latitude: loc.latitude,
            longitude: loc.longitude,
            source: loc.source,
            updatedAt: loc.updated_at,
          }
        : null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Hydrates a page of user rows with one query per related table instead of
   * four per user. List endpoints use this so the work per request stays flat
   * as the user table grows.
   */
  private async hydrateUsers(rows: any[]): Promise<User[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => String(row.id));
    const marks = placeholders(ids.length);
    const photos = new Map<string, string[]>();
    const interests = new Map<string, string[]>();
    const intents = new Map<string, string[]>();
    const locations = new Map<string, any>();

    for (const photo of await all<any>(
      `SELECT user_id, url FROM profile_photos WHERE user_id IN (${marks}) ORDER BY display_order ASC`,
      ids
    )) {
      if (!isProfilePhotoRef(photo.url)) continue;
      const list = photos.get(photo.user_id) ?? [];
      list.push(photo.url);
      photos.set(photo.user_id, list);
    }
    for (const item of await all<any>(`SELECT user_id, interest FROM user_interests WHERE user_id IN (${marks})`, ids)) {
      const list = interests.get(item.user_id) ?? [];
      list.push(item.interest);
      interests.set(item.user_id, list);
    }
    for (const item of await all<any>(`SELECT user_id, intent FROM user_intents WHERE user_id IN (${marks})`, ids)) {
      const normalized = normalizeIntent(item.intent);
      if (!normalized) continue;
      const list = intents.get(item.user_id) ?? [];
      list.push(normalized);
      intents.set(item.user_id, list);
    }
    for (const location of await all<any>(`SELECT * FROM user_locations WHERE user_id IN (${marks})`, ids)) {
      locations.set(location.user_id, location);
    }

    return rows.map((row) => this.mapUserRow(
      row,
      photos.get(String(row.id)) ?? [],
      interests.get(String(row.id)) ?? [],
      intents.get(String(row.id)) ?? [],
      locations.get(String(row.id)) ?? null
    ));
  }

  public async updateUser(id: string, updates: Partial<User>): Promise<User | null> {
    const existing = await this.findUserById(id);
    if (!existing) return null;

    const updated = { ...existing, ...updates, isVerified: existing.isVerified, verificationStatus: existing.verificationStatus, updatedAt: new Date().toISOString() };

    await run(
      `UPDATE users SET
        name = ?, email = ?, phone = ?, date_of_birth = ?, gender = ?,
        bio = ?, occupation = ?, education = ?, relationship_goal = ?,
        avatar = ?, account_status = ?, two_factor_enabled = ?,
        phone_verified = ?, updated_at = ?
      WHERE id = ?`,
      [
        updated.name,
        updated.email || null,
        updated.phone || null,
        updated.dateOfBirth || null,
        updated.gender || '',
        updated.bio || '',
        updated.occupation || '',
        updated.education || '',
        updated.relationshipGoal || '',
        updated.avatar || '',
        updated.accountStatus || 'active',
        updated.twoFactorEnabled ? 1 : 0,
        updated.phoneVerified ? 1 : 0,
        updated.updatedAt,
        id,
      ]
    );

    if (updates.photos !== undefined) {
      await this.setUserPhotos(id, updates.photos);
    }
    if (updates.interests !== undefined) {
      await this.setUserInterests(id, updates.interests);
    }
    if (updates.intents !== undefined) {
      await this.setUserIntents(id, updates.intents);
    }
    if (updates.location) {
      await this.setUserLocation(id, updates.location.name, updates.location.latitude, updates.location.longitude);
    }

    return (await this.findUserById(id)) || null;
  }

  public async markOnboardingFinished(userId: string, stamp: string): Promise<void> {
    await run('UPDATE users SET onboarding_finished_at = COALESCE(onboarding_finished_at, ?) WHERE id = ?', [stamp, userId]);
  }

  public async setUserPhotos(userId: string, photoUrls: string[]): Promise<void> {
    await tx((q) => this.writeUserPhotos(userId, photoUrls, q));
  }

  /**
   * Replaces a profile's photo rows on an existing connection so a caller that
   * already holds a transaction keeps the whole replacement atomic. Opens no
   * second connection of its own.
   */
  public async writeUserPhotos(userId: string, photoUrls: string[], q: Queryable): Promise<void> {
    const now = new Date().toISOString();
    await run('DELETE FROM profile_photos WHERE user_id = ?', [userId], q);
    for (const [idx, url] of photoUrls.entries()) {
      await run(
        'INSERT INTO profile_photos (id, user_id, url, display_order, created_at) VALUES (?, ?, ?, ?, ?)',
        [uuidv4(), userId, url, idx, now],
        q
      );
    }
    // The avatar column mirrors the first photo, so it moves in the same write.
    await run('UPDATE users SET avatar = ? WHERE id = ?', [photoUrls[0] ?? '', userId], q);
  }

  public async setUserInterests(userId: string, interests: string[]): Promise<void> {
    await tx(async (q) => {
      await run('DELETE FROM user_interests WHERE user_id = ?', [userId], q);
      for (const item of interests) {
        await run('INSERT INTO user_interests (user_id, interest) VALUES (?, ?)', [userId, item], q);
      }
    });
  }

  public async setUserIntents(userId: string, intents: string[]): Promise<void> {
    await tx(async (q) => {
      await run('DELETE FROM user_intents WHERE user_id = ?', [userId], q);
      for (const item of intents) {
        await run('INSERT INTO user_intents (user_id, intent) VALUES (?, ?)', [userId, item], q);
      }
    });
  }

  public async setUserLocation(userId: string, name: string, lat?: number, lng?: number, source: LocationSource = 'manual'): Promise<void> {
    await run(
      `INSERT INTO user_locations (user_id, name, latitude, longitude, updated_at, source)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, latitude = excluded.latitude,
         longitude = excluded.longitude, updated_at = excluded.updated_at, source = excluded.source`,
      [userId, name, lat ?? null, lng ?? null, new Date().toISOString(), source]
    );
    await this.cancelTalkNowSession(userId);
  }

  public async clearUserLocation(userId: string): Promise<void> {
    await run('DELETE FROM user_locations WHERE user_id = ?', [userId]);
    await this.cancelTalkNowSession(userId);
  }

  public async setDiscoveryPreferences(userId: string, profileVisible?: boolean, radius?: number): Promise<User | undefined> {
    await run(
      `UPDATE users SET profile_visible = COALESCE(?::int, profile_visible),
        discovery_radius_km = COALESCE(?::int, discovery_radius_km) WHERE id = ?`,
      [profileVisible === undefined ? null : Number(profileVisible), radius ?? null, userId]
    );
    if (profileVisible === false) await this.cancelTalkNowSession(userId);
    return this.findUserById(userId);
  }

  public async setActiveStatus(userId: string, active: boolean): Promise<User | undefined> {
    await run('UPDATE users SET active_status = ?::int WHERE id = ?', [active ? 1 : 0, userId]);
    return this.findUserById(userId);
  }

  // --- Settings: matching and dating preferences -------------------------
  //
  // Both live in their own table keyed by user, so a partial update only ever
  // writes the fields it was given and cannot clear unrelated profile columns.

  public async getMatchingPreferences(userId: string): Promise<MatchingPreferences> {
    const row = await one<any>('SELECT * FROM matching_preferences WHERE user_id = ?', [userId]);
    return {
      interestedIn: row?.interested_in ?? [],
      minAge: row?.min_age ?? 18,
      maxAge: row?.max_age ?? 60,
      relationshipIntent: row?.relationship_intent ?? [],
      preferredInterests: row?.preferred_interests ?? [],
      preferredHobbies: row?.preferred_hobbies ?? [],
    };
  }

  public async setMatchingPreferences(userId: string, patch: Partial<MatchingPreferences>): Promise<MatchingPreferences> {
    const next = { ...(await this.getMatchingPreferences(userId)), ...patch };
    await run(
      `INSERT INTO matching_preferences
        (user_id, interested_in, min_age, max_age, relationship_intent, preferred_interests, preferred_hobbies, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET interested_in = excluded.interested_in, min_age = excluded.min_age,
         max_age = excluded.max_age, relationship_intent = excluded.relationship_intent,
         preferred_interests = excluded.preferred_interests, preferred_hobbies = excluded.preferred_hobbies,
         updated_at = excluded.updated_at`,
      [userId, next.interestedIn, next.minAge, next.maxAge, next.relationshipIntent, next.preferredInterests, next.preferredHobbies, new Date().toISOString()]
    );
    return next;
  }

  public async getDatingPreferences(userId: string): Promise<DatingPreferences> {
    const row = await one<any>('SELECT * FROM dating_preferences WHERE user_id = ?', [userId]);
    return {
      relationshipGoals: row?.relationship_goals ?? [],
      datingIntentions: row?.dating_intentions ?? [],
      connectionType: row?.connection_type ?? [],
      communicationPreferences: row?.communication_preferences ?? [],
      lifestylePreferences: row?.lifestyle_preferences ?? [],
    };
  }

  public async setDatingPreferences(userId: string, patch: Partial<DatingPreferences>): Promise<DatingPreferences> {
    const next = { ...(await this.getDatingPreferences(userId)), ...patch };
    await run(
      `INSERT INTO dating_preferences
        (user_id, relationship_goals, dating_intentions, connection_type, communication_preferences, lifestyle_preferences, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET relationship_goals = excluded.relationship_goals,
         dating_intentions = excluded.dating_intentions, connection_type = excluded.connection_type,
         communication_preferences = excluded.communication_preferences,
         lifestyle_preferences = excluded.lifestyle_preferences, updated_at = excluded.updated_at`,
      [userId, next.relationshipGoals, next.datingIntentions, next.connectionType, next.communicationPreferences, next.lifestylePreferences, new Date().toISOString()]
    );
    return next;
  }

  public async getProfileTags(userId: string): Promise<ProfileTags> {
    const rows = await all<{ kind: string; value: string }>(
      'SELECT kind, value FROM user_profile_tags WHERE user_id = ? ORDER BY value',
      [userId]
    );
    return {
      hobbies: rows.filter((row) => row.kind === 'hobby').map((row) => row.value),
      gaming: rows.filter((row) => row.kind === 'gaming').map((row) => row.value),
    };
  }

  public async setProfileTags(userId: string, kind: 'hobby' | 'gaming', values: string[]): Promise<ProfileTags> {
    await tx(async (q) => {
      await run('DELETE FROM user_profile_tags WHERE user_id = ? AND kind = ?', [userId, kind], q);
      for (const value of values) {
        await run('INSERT INTO user_profile_tags (user_id, kind, value) VALUES (?, ?, ?)', [userId, kind, value], q);
      }
    });
    return this.getProfileTags(userId);
  }

  public async getPrompts(userId: string): Promise<ProfilePrompt[]> {
    const rows = await all<{ prompt_key: string; answer: string }>(
      'SELECT prompt_key, answer FROM user_prompts WHERE user_id = ? ORDER BY prompt_key',
      [userId]
    );
    return rows.map((row) => ({ promptKey: row.prompt_key, answer: row.answer }));
  }

  public async setPrompts(userId: string, prompts: ProfilePrompt[]): Promise<ProfilePrompt[]> {
    await tx(async (q) => {
      await run('DELETE FROM user_prompts WHERE user_id = ?', [userId], q);
      const now = new Date().toISOString();
      for (const prompt of prompts) {
        await run(
          'INSERT INTO user_prompts (user_id, prompt_key, answer, updated_at) VALUES (?, ?, ?, ?)',
          [userId, prompt.promptKey, prompt.answer, now],
          q
        );
      }
    });
    return this.getPrompts(userId);
  }

  /**
   * Discovery candidates, most recently updated first and bounded so a single
   * request can never hydrate the whole user table.
   */
  public async getActiveUsersForDiscovery(excludeId?: string, limit = DISCOVERY_CANDIDATE_LIMIT): Promise<User[]> {
    let query = "SELECT * FROM users WHERE account_status = 'active' AND profile_visible = 1";
    const params: any[] = [];
    if (excludeId) {
      query += ` AND id != ? AND id NOT IN (
        SELECT blocked_id FROM blocks WHERE blocker_id = ?
        UNION
        SELECT blocker_id FROM blocks WHERE blocked_id = ?
      )`;
      params.push(excludeId, excludeId, excludeId);
    }
    query += ' ORDER BY updated_at DESC LIMIT ?';
    params.push(Math.max(1, Math.min(limit, DISCOVERY_CANDIDATE_LIMIT)));
    const rows = await all<any>(query, params);
    return (await this.hydrateUsers(rows)).filter((user) => getOnboardingProgress(user).completed);
  }

  public getAllActiveUsers(excludeId?: string): Promise<User[]> {
    return this.getActiveUsersForDiscovery(excludeId);
  }

  /**
   * People a viewer is allowed to see, whose name or one of whose interests
   * contains the query. It runs over the same candidate set as discovery, so a
   * profile that is private, incomplete, inactive or blocked stays out of
   * search results too.
   */
  public async searchUsers(excludeId: string, query: string, limit = 30): Promise<User[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const candidates = await this.getActiveUsersForDiscovery(excludeId);
    // Hobbies and gaming interests are what the profile shows as vibes too, so
    // a vibe search has to reach them, not just the onboarding interests. One
    // query for the whole page rather than one per candidate.
    const tags = await this.getTagsForUsers(candidates.map((user) => user.id));
    return candidates
      .filter((user) =>
        user.name.toLowerCase().includes(needle) ||
        user.interests.some((interest) => interest.toLowerCase().includes(needle)) ||
        (tags.get(user.id) ?? []).some((tag) => tag.toLowerCase().includes(needle)))
      .slice(0, Math.max(1, Math.min(limit, 50)));
  }

  /** Every hobby and gaming interest for a page of users, in one query. */
  public async getTagsForUsers(userIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (!userIds.length) return map;
    const marks = placeholders(userIds.length);
    const rows = await all<{ user_id: string; value: string }>(
      `SELECT user_id, value FROM user_profile_tags WHERE user_id IN (${marks}) ORDER BY value`,
      userIds
    );
    for (const row of rows) {
      const list = map.get(row.user_id) ?? [];
      list.push(row.value);
      map.set(row.user_id, list);
    }
    return map;
  }

  /** Active Talk Now topics for a page of users, resolved in one query. */
  public async getActiveTalkNowTopics(userIds: string[]): Promise<Map<string, string>> {
    const topics = new Map<string, string>();
    if (!userIds.length) return topics;
    const marks = placeholders(userIds.length);
    const rows = await all<any>(
      `SELECT user_id, topic FROM talk_now_sessions
       WHERE status = 'searching' AND expires_at > ? AND user_id IN (${marks})
       ORDER BY started_at ASC`,
      [new Date().toISOString(), ...userIds]
    );
    for (const row of rows) if (!topics.has(row.user_id)) topics.set(row.user_id, row.topic);
    return topics;
  }

  public async createTalkNowSession(session: TalkNowSession): Promise<TalkNowSession> {
    await run("UPDATE talk_now_sessions SET status = 'cancelled' WHERE user_id = ? AND status = 'searching'", [session.userId]);
    // One session per user: an older match they never opened is closed out.
    await run("UPDATE talk_now_sessions SET status = 'done' WHERE user_id = ? AND status = 'matched'", [session.userId]);

    await run(
      `INSERT INTO talk_now_sessions (id, user_id, topic, status, latitude, longitude, started_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        session.id,
        session.userId,
        session.topic,
        session.status,
        session.latitude ?? null,
        session.longitude ?? null,
        session.startedAt,
        session.expiresAt,
      ]
    );

    return session;
  }

  public async getActiveSession(userId: string): Promise<TalkNowSession | undefined> {
    const row = await one<any>(
      `SELECT * FROM talk_now_sessions
       WHERE user_id = ? AND status = 'searching' AND expires_at > ?
       ORDER BY started_at DESC LIMIT 1`,
      [userId, new Date().toISOString()]
    );

    if (!row) return undefined;
    return {
      id: row.id,
      userId: row.user_id,
      topic: row.topic,
      status: row.status,
      latitude: row.latitude,
      longitude: row.longitude,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      matchedAt: row.matched_at,
    };
  }

  public async cancelTalkNowSession(userId: string): Promise<boolean> {
    const changed = await run(
      "UPDATE talk_now_sessions SET status = 'cancelled' WHERE user_id = ? AND status = 'searching'",
      [userId]
    );
    return changed > 0;
  }

  public async markTalkNowSessionMatched(sessionId: string, matchId?: string): Promise<void> {
    await run("UPDATE talk_now_sessions SET status = 'matched', matched_at = ?, matched_match_id = ? WHERE id = ?", [
      new Date().toISOString(),
      matchId ?? null,
      sessionId,
    ]);
  }

  /** Sessions whose 15 minutes ran out stop being offered to anyone. */
  public async expireTalkNowSessions(): Promise<void> {
    const now = new Date().toISOString();
    await run("UPDATE talk_now_sessions SET status = 'expired' WHERE status = 'searching' AND expires_at <= ?", [now]);
    // A match nobody came back for is not offered again forever.
    const stale = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    await run("UPDATE talk_now_sessions SET status = 'done' WHERE status = 'matched' AND matched_at <= ?", [stale]);
  }

  /** The session this user is waiting on, if any, with its expiry. */
  public async getSearchingTalkNowSession(userId: string): Promise<TalkNowSession | undefined> {
    return this.getActiveSession(userId);
  }

  /**
   * A match this user has not seen yet: their waiting session was matched by
   * someone who joined later. Read by the waiting screen's poll, because the
   * socket that used to announce it is not attached on Vercel.
   */
  public async getUnseenTalkNowMatch(
    userId: string
  ): Promise<{ sessionId: string; matchId: string; topic: string; matchedAt: string } | undefined> {
    const row = await one<any>(
      `SELECT id, matched_match_id, topic, matched_at FROM talk_now_sessions
       WHERE user_id = ? AND status = 'matched' AND matched_match_id IS NOT NULL AND matched_at > ?
       ORDER BY matched_at DESC LIMIT 1`,
      [userId, new Date(Date.now() - 30 * 60 * 1000).toISOString()]
    );
    if (!row) return undefined;
    return { sessionId: row.id, matchId: row.matched_match_id, topic: row.topic, matchedAt: row.matched_at };
  }

  /** Called when the matched screen has been shown, so a reload does not reopen it. */
  public async acknowledgeTalkNowMatch(userId: string): Promise<boolean> {
    const changed = await run(
      "UPDATE talk_now_sessions SET status = 'done' WHERE user_id = ? AND status = 'matched'",
      [userId]
    );
    return changed > 0;
  }

  /**
   * Topics somebody eligible is waiting on right now, within range. The client
   * uses this to say plainly that nobody is on the chosen topic instead of
   * leaving the search running silently.
   */
  public async getAvailableTalkNowTopics(userId: string): Promise<string[]> {
    const user = await this.findUserById(userId);
    const origin = freshCoordinates(user?.location);
    if (!user || !origin) return [];
    const radius = user.discoveryRadiusKm ?? DEFAULT_RADIUS;
    const rows = await all<any>(
      `SELECT s.user_id, s.topic, s.latitude, s.longitude FROM talk_now_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.user_id != ?
         AND s.status = 'searching'
         AND s.expires_at > ?
         AND u.account_status = 'active'
         AND u.profile_visible = 1
         AND s.user_id NOT IN (
           SELECT blocked_id FROM blocks WHERE blocker_id = ?
           UNION
           SELECT blocker_id FROM blocks WHERE blocked_id = ?
         )`,
      [userId, new Date().toISOString(), userId, userId]
    );
    const topics = new Set<string>();
    for (const row of rows) {
      const other = await this.findUserById(String(row.user_id ?? ''));
      const coordinates = freshCoordinates(other?.location) ??
        (typeof row.latitude === 'number' && typeof row.longitude === 'number'
          ? { latitude: row.latitude, longitude: row.longitude }
          : null);
      if (!coordinates) continue;
      const limit = Math.min(radius, other?.discoveryRadiusKm ?? DEFAULT_RADIUS);
      if (distanceKm(origin, coordinates) > limit) continue;
      topics.add(String(row.topic));
    }
    return [...topics];
  }

  public async findTalkNowMatch(
    userId: string,
    topic: string
  ): Promise<{ candidate: User; candidateSessionId: string; distance: number } | null> {
    const user = await this.findUserById(userId);
    const origin = freshCoordinates(user?.location);
    if (!user || !origin || !user.profileVisible || !getOnboardingProgress(user).completed) return null;
    const now = new Date().toISOString();
    const normalizedTopic = topic.toLowerCase();

    const otherSessions = await all<any>(
      `SELECT s.id, s.user_id, s.topic FROM talk_now_sessions s
       JOIN users u ON s.user_id = u.id
       WHERE s.user_id != ?
         AND s.status = 'searching'
         AND s.expires_at > ?
         AND u.account_status = 'active'
         AND u.profile_visible = 1
         AND s.user_id NOT IN (
           SELECT blocked_id FROM blocks WHERE blocker_id = ?
           UNION
           SELECT blocker_id FROM blocks WHERE blocked_id = ?
         )
       ORDER BY s.started_at ASC`,
      [userId, now, userId, userId]
    );

    for (const s of otherSessions) {
      const sTopic = String(s.topic).toLowerCase();
      if (normalizedTopic === 'general' || sTopic === 'general' || sTopic === normalizedTopic) {
        const candidate = await this.findUserById(s.user_id);
        const coordinates = freshCoordinates(candidate?.location);
        if (!candidate || !coordinates || !getOnboardingProgress(candidate).completed) continue;
        const distance = distanceKm(origin, coordinates);
        if (distance <= Math.min(user.discoveryRadiusKm ?? DEFAULT_RADIUS, candidate.discoveryRadiusKm ?? DEFAULT_RADIUS)) {
          return { candidate, candidateSessionId: s.id, distance };
        }
      }
    }

    return null;
  }

  public async createMatch(userAId: string, userBId: string, topic: string): Promise<Match> {
    const existing = await one<any>(
      `SELECT * FROM matches
       WHERE status = 'active'
         AND ((user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?))
       LIMIT 1`,
      [userAId, userBId, userBId, userAId]
    );

    if (existing) {
      return {
        id: existing.id,
        userAId: existing.user_a_id,
        userBId: existing.user_b_id,
        topic: existing.topic,
        status: existing.status,
        createdAt: existing.created_at,
      };
    }

    const id = uuidv4();
    const now = new Date().toISOString();
    await run('INSERT INTO matches (id, user_a_id, user_b_id, topic, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      userAId,
      userBId,
      topic,
      'active',
      now,
    ]);

    return { id, userAId, userBId, topic, status: 'active', createdAt: now };
  }

  public async getMatchesForUser(userId: string): Promise<Match[]> {
    const rows = await all<any>(
      "SELECT * FROM matches WHERE status = 'active' AND (user_a_id = ? OR user_b_id = ?) ORDER BY created_at DESC",
      [userId, userId]
    );

    return rows.map((r) => ({
      id: r.id,
      userAId: r.user_a_id,
      userBId: r.user_b_id,
      topic: r.topic,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  public async findMatchById(matchId: string): Promise<Match | undefined> {
    const r = await one<any>('SELECT * FROM matches WHERE id = ?', [matchId]);
    if (!r) return undefined;
    return {
      id: r.id,
      userAId: r.user_a_id,
      userBId: r.user_b_id,
      topic: r.topic,
      status: r.status,
      createdAt: r.created_at,
    };
  }

  public async hasBlockBetween(firstId: string, secondId: string): Promise<boolean> {
    const row = await one(
      `SELECT 1 FROM blocks
       WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
      [firstId, secondId, secondId, firstId]
    );
    return Boolean(row);
  }

  // --- Likes and mutual matches -----------------------------------------
  /**
   * One like, stored once. When the other person had already liked back, the
   * match is created inside the same transaction, so two likes arriving at the
   * same moment can never both miss each other and leave a pair unmatched.
   */
  public async createLike(
    fromUserId: string,
    toUserId: string
  ): Promise<{ created: boolean; mutual: boolean; matchId?: string }> {
    const pairKey = [fromUserId, toUserId].sort().join(':');
    return tx(async (q) => {
      await run('SELECT pg_advisory_xact_lock(hashtext(?))', [pairKey], q);
      const inserted = await run(
        'INSERT INTO likes (from_user_id, to_user_id, created_at) VALUES (?, ?, ?) ON CONFLICT (from_user_id, to_user_id) DO NOTHING',
        [fromUserId, toUserId, new Date().toISOString()],
        q
      );
      const reverse = await one(
        'SELECT 1 FROM likes WHERE from_user_id = ? AND to_user_id = ?',
        [toUserId, fromUserId],
        q
      );
      if (!reverse) return { created: inserted > 0, mutual: false };

      const existing = await one<{ id: string }>(
        `SELECT id FROM matches
         WHERE status = 'active'
           AND ((user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?))
         LIMIT 1`,
        [fromUserId, toUserId, toUserId, fromUserId],
        q
      );
      if (existing) return { created: inserted > 0, mutual: true, matchId: existing.id };

      const id = uuidv4();
      await run(
        'INSERT INTO matches (id, user_a_id, user_b_id, topic, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [id, fromUserId, toUserId, 'Mutual like', 'active', new Date().toISOString()],
        q
      );
      return { created: inserted > 0, mutual: true, matchId: id };
    });
  }

  public async removeLike(fromUserId: string, toUserId: string): Promise<boolean> {
    const removed = await run('DELETE FROM likes WHERE from_user_id = ? AND to_user_id = ?', [fromUserId, toUserId]);
    return removed > 0;
  }

  public async hasLiked(fromUserId: string, toUserId: string): Promise<boolean> {
    return Boolean(await one('SELECT 1 FROM likes WHERE from_user_id = ? AND to_user_id = ?', [fromUserId, toUserId]));
  }

  public async hasMutualLike(firstId: string, secondId: string): Promise<boolean> {
    const row = await one(
      `SELECT 1 FROM likes a JOIN likes b ON b.from_user_id = a.to_user_id AND b.to_user_id = a.from_user_id
       WHERE a.from_user_id = ? AND a.to_user_id = ?`,
      [firstId, secondId]
    );
    return Boolean(row);
  }

  /** Which of these people the viewer has already liked, for one discovery page. */
  public async getLikedUserIds(fromUserId: string, toUserIds: string[]): Promise<Set<string>> {
    const liked = new Set<string>();
    if (!toUserIds.length) return liked;
    const rows = await all<{ to_user_id: string }>(
      `SELECT to_user_id FROM likes WHERE from_user_id = ? AND to_user_id IN (${placeholders(toUserIds.length)})`,
      [fromUserId, ...toUserIds]
    );
    for (const row of rows) liked.add(row.to_user_id);
    return liked;
  }

  /** People who liked the viewer and are still reachable, newest first. */
  public async getIncomingLikes(
    userId: string,
    limit = 50
  ): Promise<Array<{ userId: string; createdAt: string; likedBack: boolean }>> {
    const rows = await all<any>(
      `SELECT l.from_user_id, l.created_at,
              EXISTS (SELECT 1 FROM likes r WHERE r.from_user_id = ? AND r.to_user_id = l.from_user_id) AS liked_back
       FROM likes l
       JOIN users u ON u.id = l.from_user_id
       WHERE l.to_user_id = ?
         AND u.account_status = 'active'
         AND u.profile_visible = 1
         AND l.from_user_id NOT IN (
           SELECT blocked_id FROM blocks WHERE blocker_id = ?
           UNION
           SELECT blocker_id FROM blocks WHERE blocked_id = ?
         )
       ORDER BY l.created_at DESC
       LIMIT ?`,
      [userId, userId, userId, userId, Math.max(1, Math.min(limit, 100))]
    );
    return rows.map((row) => ({
      userId: row.from_user_id,
      createdAt: row.created_at,
      likedBack: row.liked_back === true || row.liked_back === 1,
    }));
  }

  public async findActiveMatch(firstId: string, secondId: string): Promise<Match | undefined> {
    const row = await one<any>(
      `SELECT * FROM matches
       WHERE status = 'active'
         AND ((user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?))
       LIMIT 1`,
      [firstId, secondId, secondId, firstId]
    );
    if (!row) return undefined;
    return {
      id: row.id,
      userAId: row.user_a_id,
      userBId: row.user_b_id,
      topic: row.topic,
      status: row.status,
      createdAt: row.created_at,
    };
  }

  // --- In-app notifications (the header heart list) ----------------------
  public async addNotification(input: {
    userId: string;
    type: 'like' | 'match' | 'talk_now';
    actorId?: string | null;
    matchId?: string | null;
    topic?: string | null;
  }): Promise<void> {
    await run(
      'INSERT INTO notifications (id, user_id, type, actor_id, match_id, topic, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        uuidv4(),
        input.userId,
        input.type,
        input.actorId ?? null,
        input.matchId ?? null,
        input.topic ?? null,
        new Date().toISOString(),
      ]
    );
  }

  public async listNotifications(
    userId: string,
    limit = 50
  ): Promise<
    Array<{
      id: string;
      type: 'like' | 'match' | 'talk_now';
      actorId: string | null;
      actorName: string | null;
      actorAvatar: string | null;
      matchId: string | null;
      topic: string | null;
      createdAt: string;
      readAt: string | null;
    }>
  > {
    const rows = await all<any>(
      `SELECT n.*, u.name AS actor_name, u.avatar AS actor_avatar,
              (SELECT p.url FROM profile_photos p WHERE p.user_id = n.actor_id ORDER BY p.display_order ASC LIMIT 1) AS actor_photo
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC
       LIMIT ?`,
      [userId, Math.max(1, Math.min(limit, 100))]
    );
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      actorId: row.actor_id ?? null,
      actorName: row.actor_name ?? null,
      actorAvatar: row.actor_photo || row.actor_avatar || null,
      matchId: row.match_id ?? null,
      topic: row.topic ?? null,
      createdAt: row.created_at,
      readAt: row.read_at ?? null,
    }));
  }

  public async countUnreadNotifications(userId: string): Promise<number> {
    const row = await one<{ count: string }>(
      'SELECT count(*)::text AS count FROM notifications WHERE user_id = ? AND read_at IS NULL',
      [userId]
    );
    return Number(row?.count ?? 0);
  }

  public async markNotificationsRead(userId: string, ids?: string[]): Promise<number> {
    const now = new Date().toISOString();
    if (ids && ids.length) {
      return run(
        `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${placeholders(ids.length)})`,
        [now, userId, ...ids]
      );
    }
    return run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [now, userId]);
  }

  public async getConversationPeer(matchId: string, userId: string): Promise<string | null> {
    const match = await this.findMatchById(matchId);
    if (!match || match.status !== 'active') return null;
    const peerId = match.userAId === userId ? match.userBId :
      match.userBId === userId ? match.userAId : null;
    if (!peerId || await this.hasBlockBetween(userId, peerId)) return null;
    const peer = await this.findUserById(peerId);
    return peer?.accountStatus === 'active' && getOnboardingProgress(peer).completed ? peerId : null;
  }

  /**
   * Whether these two may talk at all: both active, visible, onboarded and
   * unblocked. Distance is deliberately not part of it, because a mutual like
   * is the consent that matters once both people have said yes.
   */
  public async canChatParticipants(userId: string, peerId: string): Promise<boolean> {
    if (userId === peerId || await this.hasBlockBetween(userId, peerId)) return false;
    const user = await this.findUserById(userId);
    const peer = await this.findUserById(peerId);
    return Boolean(user && peer && user.accountStatus === 'active' && peer.accountStatus === 'active' &&
      user.profileVisible && peer.profileVisible &&
      getOnboardingProgress(user).completed && getOnboardingProgress(peer).completed);
  }

  public async canStartConversation(userId: string, peerId: string): Promise<boolean> {
    if (userId === peerId || await this.hasBlockBetween(userId, peerId)) return false;
    const user = await this.findUserById(userId);
    const peer = await this.findUserById(peerId);
    if (!user || !peer || peer.accountStatus !== 'active' || !peer.profileVisible ||
        !getOnboardingProgress(user).completed || !getOnboardingProgress(peer).completed) return false;
    const origin = freshCoordinates(user.location);
    const destination = freshCoordinates(peer.location);
    return Boolean(origin && destination && distanceKm(origin, destination) <=
      Math.min(user.discoveryRadiusKm ?? DEFAULT_RADIUS, peer.discoveryRadiusKm ?? DEFAULT_RADIUS));
  }

  public async endMatch(matchId: string): Promise<boolean> {
    const changed = await run("UPDATE matches SET status = 'ended' WHERE id = ?", [matchId]);
    return changed > 0;
  }

  public async createMessage(
    matchId: string,
    senderId: string,
    content: string,
    clientMessageId?: string,
    replyToId?: string | null,
    kind: 'text' | 'image' | 'sticker' = 'text',
    stickerId?: string | null
  ): Promise<Message> {
    if (clientMessageId) {
      const existing = await one<any>(
        'SELECT * FROM messages WHERE match_id = ? AND sender_id = ? AND client_message_id = ?',
        [matchId, senderId, clientMessageId]
      );
      if (existing) return this.mapMessage(existing);
    }
    const id = uuidv4();
    const now = new Date().toISOString();
    const inserted = await one<{ seq: string | number }>(
      `INSERT INTO messages (id, match_id, sender_id, content, created_at, client_message_id, reply_to_message_id, kind, sticker_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`,
      [id, matchId, senderId, content, now, clientMessageId ?? null, replyToId ?? null, kind, stickerId ?? null]
    );

    // The cursor goes back with the send so the client can poll from here
    // without a second round trip.
    return {
      id, matchId, senderId, content, createdAt: now, clientMessageId,
      seq: inserted ? Number(inserted.seq) : undefined,
      replyToId: replyToId ?? undefined,
      kind,
      stickerId: stickerId ?? undefined,
      ...(kind === 'image' ? { mediaUrl: `/matches/${matchId}/messages/${id}/media` } : {}),
    };
  }

  public async getMessagesForMatch(matchId: string, limit = 50): Promise<Message[]> {
    const rows = await all<any>(
      `SELECT m.*, r.content AS reply_content, r.sender_id AS reply_sender_id
         FROM messages m
         LEFT JOIN messages r ON r.id = m.reply_to_message_id
        WHERE m.match_id = ? ORDER BY m.created_at DESC, m.seq DESC LIMIT ?`,
      [matchId, limit]
    );
    return rows.reverse().map((row) => this.mapMessage(row));
  }

  private mapMessage(row: any): Message {
    return {
      id: row.id,
      matchId: row.match_id,
      senderId: row.sender_id,
      content: row.content,
      createdAt: row.created_at,
      clientMessageId: row.client_message_id ?? undefined,
      deliveredAt: row.delivered_at ?? undefined,
      seq: row.seq === undefined || row.seq === null ? undefined : Number(row.seq),
      replyToId: row.reply_to_message_id ?? undefined,
      replyTo: row.reply_content === undefined || row.reply_content === null
        ? null
        : { id: row.reply_to_message_id, senderId: row.reply_sender_id, content: row.reply_content },
      kind: (row.kind === 'image' || row.kind === 'sticker' ? row.kind : 'text') as Message['kind'],
      stickerId: row.sticker_id ?? undefined,
      ...(row.kind === 'image'
        ? { mediaUrl: `/matches/${row.match_id}/messages/${row.id}/media` }
        : {}),
    };
  }

  /**
   * Messages newer than `afterSeq`, oldest first. HTTP polling uses this so a
   * client that was offline still receives everything it missed.
   */
  public async getMessagesAfter(matchId: string, afterSeq: number, limit = 100): Promise<Message[]> {
    const rows = await all<any>(
      `SELECT m.*, r.content AS reply_content, r.sender_id AS reply_sender_id
         FROM messages m
         LEFT JOIN messages r ON r.id = m.reply_to_message_id
        WHERE m.match_id = ? AND m.seq > ? ORDER BY m.seq ASC LIMIT ?`,
      [matchId, Math.max(0, Math.trunc(afterSeq)), limit]
    );
    return rows.map((row) => this.mapMessage(row));
  }

  /** Stores the bytes of an image message. One picture per message. */
  public async saveMessageMedia(
    messageId: string,
    mimeType: string,
    bytes: Buffer
  ): Promise<void> {
    await run(
      `INSERT INTO message_attachments (message_id, mime_type, byte_size, bytes, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(message_id) DO UPDATE SET mime_type = excluded.mime_type,
         byte_size = excluded.byte_size, bytes = excluded.bytes`,
      [messageId, mimeType, bytes.length, bytes, new Date().toISOString()]
    );
  }

  public async readMessageMedia(
    messageId: string
  ): Promise<{ mimeType: string; bytes: Buffer } | undefined> {
    const row = await one<{ mime_type: string; bytes: Buffer }>(
      'SELECT mime_type, bytes FROM message_attachments WHERE message_id = ?',
      [messageId]
    );
    return row ? { mimeType: row.mime_type, bytes: Buffer.from(row.bytes) } : undefined;
  }

  public async countMessages(matchId: string): Promise<number> {
    const row = await one<{ total: string | number }>('SELECT COUNT(*) AS total FROM messages WHERE match_id = ?', [matchId]);
    return Number(row?.total ?? 0);
  }

  public async getLastMessageForMatch(matchId: string): Promise<Message | undefined> {
    const row = await one<any>('SELECT * FROM messages WHERE match_id = ? ORDER BY created_at DESC, seq DESC LIMIT 1', [matchId]);
    return row ? this.mapMessage(row) : undefined;
  }

  public async markMessageDelivered(matchId: string, messageId: string, senderId: string): Promise<Message | null> {
    await run(
      `UPDATE messages SET delivered_at = ?
       WHERE id = ? AND match_id = ? AND sender_id = ? AND delivered_at IS NULL`,
      [new Date().toISOString(), messageId, matchId, senderId]
    );
    const row = await one<any>('SELECT * FROM messages WHERE id = ? AND match_id = ? AND sender_id = ?', [
      messageId,
      matchId,
      senderId,
    ]);
    return row ? this.mapMessage(row) : null;
  }

  public async blockUser(blockerId: string, blockedId: string): Promise<void> {
    const now = new Date().toISOString();
    await tx(async (q) => {
      await run(
        'INSERT INTO blocks (id, blocker_id, blocked_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
        [uuidv4(), blockerId, blockedId, now],
        q
      );
      await run(
        `UPDATE matches SET status = 'ended' WHERE status = 'active'
         AND ((user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?))`,
        [blockerId, blockedId, blockedId, blockerId],
        q
      );
    });
  }

  public async unblockUser(blockerId: string, blockedId: string): Promise<void> {
    await run('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [blockerId, blockedId]);
  }

  public async getBlockedUsers(blockerId: string): Promise<Array<{ id: string; name: string }>> {
    return all<{ id: string; name: string }>(
      `SELECT u.id, u.name FROM blocks b JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
      [blockerId]
    );
  }

  public async createPost(userId: string, caption: string, mediaUrl: string): Promise<string> {
    const id = `post_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();
    await run(
      'INSERT INTO posts (id, user_id, caption, media_url, likes_count, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      [id, userId, caption, mediaUrl, now]
    );
    return id;
  }

  public async postExists(postId: string): Promise<boolean> {
    return Boolean(await one('SELECT 1 FROM posts WHERE id = ?', [postId]));
  }

  public async toggleLike(postId: string, userId: string): Promise<boolean> {
    const exists = await one('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', [postId, userId]);
    if (exists) {
      await tx(async (q) => {
        await run('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?', [postId, userId], q);
        await run('UPDATE posts SET likes_count = GREATEST(0, likes_count - 1) WHERE id = ?', [postId], q);
      });
      return false;
    }
    await tx(async (q) => {
      await run('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)', [postId, userId], q);
      await run('UPDATE posts SET likes_count = likes_count + 1 WHERE id = ?', [postId], q);
    });
    return true;
  }

  public async getFeed(currentUserId?: string): Promise<FeedPost[]> {
    // Posts from suspended or hidden accounts never surface, and a block hides
    // both directions, so blocking someone also removes them from the feed.
    const rows = await all<any>(
      `SELECT p.*, u.name, u.avatar, u.date_of_birth, u.bio, u.verification_status
       FROM posts p JOIN users u ON p.user_id = u.id
       WHERE u.account_status = 'active' AND u.profile_visible = 1
         AND (?::text IS NULL OR p.user_id NOT IN (
           SELECT blocked_id FROM blocks WHERE blocker_id = ?
           UNION
           SELECT blocker_id FROM blocks WHERE blocked_id = ?
         ))
       ORDER BY p.created_at DESC LIMIT 30`,
      [currentUserId ?? null, currentUserId ?? null, currentUserId ?? null]
    );

    const posts: FeedPost[] = [];
    for (const r of rows) {
      let likedByMe = false;
      if (currentUserId) {
        likedByMe = Boolean(await one('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', [r.id, currentUserId]));
      }

      posts.push({
        id: r.id,
        userId: r.user_id,
        caption: r.caption,
        visibility: 'PUBLIC',
        createdAt: r.created_at,
        media: [{ id: `m_${r.id}`, url: r.media_url, position: 1 }],
        user: {
          id: r.user_id,
          name: r.name,
          age: getAge(r.date_of_birth) ?? 0,
          avatar: r.avatar,
          bio: r.bio,
          verificationStatus: r.verification_status,
          isVerified: r.verification_status === 'verified',
        },
        likeCount: r.likes_count,
        commentCount: 0,
        likedByMe,
      });
    }
    return posts;
  }

  public async createStory(userId: string, mediaUrl: string): Promise<void> {
    const id = `story_${Date.now()}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
    await run('INSERT INTO stories (id, user_id, media_url, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', [
      id,
      userId,
      mediaUrl,
      expiresAt,
      now.toISOString(),
    ]);
  }

  public async getStories(viewerId?: string): Promise<any[]> {
    const rows = await all<any>(
      `SELECT s.*, u.name, u.avatar, u.verification_status
       FROM stories s
       JOIN users u ON s.user_id = u.id
       WHERE s.expires_at > ?
         AND u.account_status = 'active' AND u.profile_visible = 1
         AND (?::text IS NULL OR s.user_id NOT IN (
           SELECT blocked_id FROM blocks WHERE blocker_id = ?
           UNION
           SELECT blocker_id FROM blocks WHERE blocked_id = ?
         ))
       ORDER BY s.created_at DESC`,
      [new Date().toISOString(), viewerId ?? null, viewerId ?? null, viewerId ?? null]
    );

    const groups = new Map<string, any>();
    for (const r of rows) {
      if (!groups.has(r.user_id)) {
        groups.set(r.user_id, {
          user: {
            id: r.user_id,
            name: r.name,
            avatar: r.avatar,
            isVerified: r.verification_status === 'verified',
          },
          stories: [],
        });
      }
      groups.get(r.user_id).stories.push({
        id: r.id,
        mediaUrl: r.media_url,
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        viewCount: 1,
        viewedByMe: false,
      });
    }

    return Array.from(groups.values());
  }

  // --- Terms acceptance -------------------------------------------------
  public async acceptTerms(userId: string, version: string): Promise<User | null> {
    const stamp = new Date().toISOString();
    await run('UPDATE users SET terms_version = ?, terms_accepted_at = ?, updated_at = ? WHERE id = ?', [
      version,
      stamp,
      stamp,
      userId,
    ]);
    return (await this.findUserById(userId)) ?? null;
  }

  // --- Reports ----------------------------------------------------------
  public async createReport(input: {
    reporterId: string;
    reportedUserId: string;
    matchId?: string | null;
    messageId?: string | null;
    reason: string;
    details?: string;
  }): Promise<string> {
    const id = uuidv4();
    await run(
      `INSERT INTO reports (id, reporter_id, reported_user_id, match_id, message_id, reason, details, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      [
        id,
        input.reporterId,
        input.reportedUserId,
        input.matchId ?? null,
        input.messageId ?? null,
        input.reason,
        (input.details ?? '').slice(0, 1000),
        new Date().toISOString(),
      ]
    );
    return id;
  }

  public async findMessageById(messageId: string): Promise<Message | undefined> {
    const row = await one<any>('SELECT * FROM messages WHERE id = ?', [messageId]);
    return row ? this.mapMessage(row) : undefined;
  }

  public async getOpenReportCount(): Promise<number> {
    const row = await one<{ total: string | number }>("SELECT COUNT(*) AS total FROM reports WHERE status = 'open'");
    return Number(row?.total ?? 0);
  }

  // --- Push tokens and notification preferences -------------------------
  public async addPushToken(userId: string, token: string, platform: string): Promise<void> {
    const now = new Date().toISOString();
    // One account should not be able to collect an unbounded list of devices:
    // every chat message fans out to all of them.
    const known = await one('SELECT 1 FROM push_tokens WHERE user_id = ? AND token = ?', [userId, token]);
    if (!known) {
      const row = await one<{ total: string | number }>('SELECT COUNT(*) AS total FROM push_tokens WHERE user_id = ?', [userId]);
      const total = Number(row?.total ?? 0);
      if (total >= MAX_PUSH_TOKENS_PER_USER) {
        await run(
          `DELETE FROM push_tokens WHERE id IN (
            SELECT id FROM push_tokens WHERE user_id = ? ORDER BY updated_at ASC LIMIT ?
          )`,
          [userId, total - MAX_PUSH_TOKENS_PER_USER + 1]
        );
      }
    }
    await run(
      `INSERT INTO push_tokens (id, user_id, token, platform, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, token) DO UPDATE SET platform = excluded.platform, updated_at = excluded.updated_at`,
      [uuidv4(), userId, token, platform.slice(0, 20), now, now]
    );
  }

  public async removePushToken(userId: string, token: string): Promise<void> {
    await run('DELETE FROM push_tokens WHERE user_id = ? AND token = ?', [userId, token]);
  }

  public async removePushTokenValue(token: string): Promise<void> {
    await run('DELETE FROM push_tokens WHERE token = ?', [token]);
  }

  public async getPushTokens(userId: string): Promise<string[]> {
    const rows = await all<{ token: string }>('SELECT token FROM push_tokens WHERE user_id = ?', [userId]);
    return rows.map((row) => row.token);
  }

  public async getNotificationPrefs(userId: string): Promise<{ newMatches: boolean; newMessages: boolean; talkNow: boolean }> {
    const row = await one<{ new_matches: number; new_messages: number; talk_now: number }>(
      'SELECT * FROM notification_prefs WHERE user_id = ?',
      [userId]
    );
    return {
      newMatches: row ? Boolean(row.new_matches) : true,
      newMessages: row ? Boolean(row.new_messages) : true,
      talkNow: row ? Boolean(row.talk_now) : true,
    };
  }

  public async setNotificationPrefs(
    userId: string,
    updates: { newMatches?: boolean; newMessages?: boolean; talkNow?: boolean }
  ): Promise<{ newMatches: boolean; newMessages: boolean; talkNow: boolean }> {
    const current = await this.getNotificationPrefs(userId);
    const next = {
      newMatches: updates.newMatches ?? current.newMatches,
      newMessages: updates.newMessages ?? current.newMessages,
      talkNow: updates.talkNow ?? current.talkNow,
    };
    await run(
      `INSERT INTO notification_prefs (user_id, new_matches, new_messages, talk_now, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET new_matches = excluded.new_matches,
         new_messages = excluded.new_messages, talk_now = excluded.talk_now, updated_at = excluded.updated_at`,
      [userId, next.newMatches ? 1 : 0, next.newMessages ? 1 : 0, next.talkNow ? 1 : 0, new Date().toISOString()]
    );
    return next;
  }

  // --- Account deletion -------------------------------------------------
  /**
   * Removes the account and everything attached to it. Reports the user filed
   * and reports filed against the user are removed too, because they contain
   * the account identifier and the flagged content.
   */
  public async deleteAccount(userId: string, reason = ''): Promise<boolean> {
    const user = await this.findUserById(userId);
    if (!user) return false;
    const trimmedReason = reason.trim().slice(0, 500);
    return tx(async (q) => {
      await run(
        'INSERT INTO account_deletions (id, reason, created_at) VALUES (?, ?, ?)',
        [uuidv4(), trimmedReason, new Date().toISOString()],
        q
      );
      await run('DELETE FROM reports WHERE reporter_id = ? OR reported_user_id = ?', [userId, userId], q);
      // Likes and matches cascade from users; notifications also name the actor,
      // which is not a foreign key, so they go explicitly.
      await run('DELETE FROM notifications WHERE user_id = ? OR actor_id = ?', [userId, userId], q);
      if (user.email) {
        const email = user.email.trim().toLowerCase();
        await run('DELETE FROM otps WHERE phone = ?', [email], q);
        // Pending deletion requests keep the address itself, so they go too.
        await run('DELETE FROM deletion_requests WHERE email = ?', [email], q);
      }
      const changed = await run('DELETE FROM users WHERE id = ?', [userId], q);
      return changed > 0;
    });
  }

  public async deleteAccountByEmail(email: string): Promise<boolean> {
    const user = await this.findUserByEmail(email.trim().toLowerCase());
    if (!user) return false;
    return this.deleteAccount(user.id);
  }

  // --- Public deletion requests ----------------------------------------
  public async createDeletionRequest(
    email: string,
    tokenHash: string,
    reason: string,
    ttlMinutes = 60
  ): Promise<{ id: string; expiresAt: string }> {
    const id = uuidv4();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();
    await run(
      `INSERT INTO deletion_requests (id, email, token_hash, reason, status, created_at, expires_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      [id, email.trim().toLowerCase(), tokenHash, (reason ?? '').slice(0, 500), now.toISOString(), expiresAt]
    );
    return { id, expiresAt };
  }

  public async findDeletionRequestByTokenHash(
    tokenHash: string
  ): Promise<{ id: string; email: string; status: string; expires_at: string } | undefined> {
    return one<{ id: string; email: string; status: string; expires_at: string }>(
      'SELECT id, email, status, expires_at FROM deletion_requests WHERE token_hash = ?',
      [tokenHash]
    );
  }

  public async confirmDeletionRequest(id: string): Promise<void> {
    await run("UPDATE deletion_requests SET status = 'confirmed', confirmed_at = ? WHERE id = ?", [
      new Date().toISOString(),
      id,
    ]);
  }
}

export const db = new DatabaseStore();
