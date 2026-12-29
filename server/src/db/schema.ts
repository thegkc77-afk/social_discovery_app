import { pool } from './pg.js';

/**
 * Postgres schema for VibeMatch.
 *
 * Timestamps stay TEXT holding ISO-8601 UTC strings: every comparison in the
 * app is against `new Date().toISOString()`, and ISO strings sort correctly as
 * text. Boolean-ish flags stay INTEGER, matching the values the store writes.
 */
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  date_of_birth TEXT,
  gender TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  occupation TEXT DEFAULT '',
  education TEXT DEFAULT '',
  relationship_goal TEXT DEFAULT '',
  avatar TEXT DEFAULT '',
  is_verified INTEGER DEFAULT 0,
  account_status TEXT DEFAULT 'active',
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending', 'verified', 'failed')),
  two_factor_enabled INTEGER DEFAULT 0,
  phone_verified INTEGER DEFAULT 0,
  profile_visible INTEGER NOT NULL DEFAULT 1,
  discovery_radius_km INTEGER NOT NULL DEFAULT 5,
  onboarding_finished_at TEXT,
  terms_version TEXT,
  terms_accepted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otps (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  otp TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  verified INTEGER DEFAULT 0,
  attempts INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profile_photos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  display_order INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profile_photo_assets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content BYTEA NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS profile_photo_assets_owner_idx ON profile_photo_assets(user_id);

CREATE TABLE IF NOT EXISTS user_interests (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  interest TEXT NOT NULL,
  PRIMARY KEY (user_id, interest)
);

CREATE TABLE IF NOT EXISTS user_intents (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intent TEXT NOT NULL,
  PRIMARY KEY (user_id, intent)
);

CREATE TABLE IF NOT EXISTS user_locations (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  source TEXT NOT NULL DEFAULT 'manual',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS talk_now_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  status TEXT DEFAULT 'searching',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  matched_at TEXT
);

-- Which match a waiting session was paired into, so the waiting screen can be
-- told about it by polling rather than by a socket.
ALTER TABLE talk_now_sessions ADD COLUMN IF NOT EXISTS matched_match_id TEXT;

-- Session version. Every token carries the version it was issued under, and a
-- sign-out bumps this column, which kills every token issued before it. Older
-- tokens without a version read as 0, so nobody is signed out by this deploy.
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  user_a_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  status TEXT DEFAULT 'active',
  created_at TEXT NOT NULL
);

-- One row per direction. The pair is the primary key, so a second like from the
-- same person to the same person can never be stored twice.
CREATE TABLE IF NOT EXISTS likes (
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (from_user_id, to_user_id)
);
CREATE INDEX IF NOT EXISTS likes_to_user_idx ON likes(to_user_id, created_at DESC);

-- In-app alerts (the header heart list). Push is separate: it goes out through
-- the Expo tokens and the notification_prefs switches.
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  actor_id TEXT,
  match_id TEXT,
  topic TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS messages (
  seq BIGSERIAL,
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  client_message_id TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS messages_client_key
  ON messages(match_id, sender_id, client_message_id) WHERE client_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_match_idx ON messages(match_id, created_at DESC, seq DESC);
-- A reply quotes one earlier message of the same chat. Nullable: every message
-- sent before this existed, and every plain message, has no quote.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_message_id TEXT;
-- 'text', 'image' or 'sticker'. Older rows are text.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS sticker_id TEXT;

-- Chat pictures live in the database, like profile photos, so a message is one
-- row plus its bytes: no bucket, no account, nothing to expire.
CREATE TABLE IF NOT EXISTS message_attachments (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  bytes BYTEA NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meet_proposals (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  proposed_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  note TEXT DEFAULT '',
  status TEXT DEFAULT 'PENDING',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blocks (
  id TEXT PRIMARY KEY,
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE(blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caption TEXT,
  media_url TEXT NOT NULL,
  likes_count INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS post_likes (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_url TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  reported_user_id TEXT NOT NULL,
  match_id TEXT,
  message_id TEXT,
  reason TEXT NOT NULL,
  details TEXT DEFAULT '',
  status TEXT DEFAULT 'open',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_created_idx ON reports(created_at DESC);

CREATE TABLE IF NOT EXISTS push_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  platform TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, token)
);
CREATE INDEX IF NOT EXISTS push_tokens_user_idx ON push_tokens(user_id);

CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  new_matches INTEGER NOT NULL DEFAULT 1,
  new_messages INTEGER NOT NULL DEFAULT 1,
  talk_now INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deletion_requests (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS deletion_requests_email_idx ON deletion_requests(email);

-- Active status ("show when I was last active") and the preference tables the
-- Settings module writes to. Every one cascades from users, so account deletion
-- removes them without a second cleanup path.
ALTER TABLE users ADD COLUMN IF NOT EXISTS active_status INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_reason TEXT DEFAULT '';

CREATE TABLE IF NOT EXISTS matching_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  interested_in TEXT[] NOT NULL DEFAULT '{}',
  min_age INTEGER NOT NULL DEFAULT 18,
  max_age INTEGER NOT NULL DEFAULT 60,
  relationship_intent TEXT[] NOT NULL DEFAULT '{}',
  preferred_interests TEXT[] NOT NULL DEFAULT '{}',
  preferred_hobbies TEXT[] NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dating_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  relationship_goals TEXT[] NOT NULL DEFAULT '{}',
  dating_intentions TEXT[] NOT NULL DEFAULT '{}',
  connection_type TEXT[] NOT NULL DEFAULT '{}',
  communication_preferences TEXT[] NOT NULL DEFAULT '{}',
  lifestyle_preferences TEXT[] NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_profile_tags (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('hobby', 'gaming')),
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, value)
);

CREATE TABLE IF NOT EXISTS user_prompts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prompt_key TEXT NOT NULL,
  answer TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, prompt_key)
);

-- The reason a user gave when deleting. No identifier is kept, so this records
-- why accounts go without retaining anything that points back to a person.
CREATE TABLE IF NOT EXISTS account_deletions (
  id TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- Indexes for the reads every signed-in screen makes. Without these the
-- profile hydrate, the photo endpoint and discovery each scanned a whole
-- table, which is what made a phone wait on queries that should be lookups.
CREATE INDEX IF NOT EXISTS profile_photos_owner_idx ON profile_photos(user_id, display_order);
CREATE INDEX IF NOT EXISTS matches_user_a_idx ON matches(user_a_id, status);
CREATE INDEX IF NOT EXISTS matches_user_b_idx ON matches(user_b_id, status);
CREATE INDEX IF NOT EXISTS blocks_blocked_idx ON blocks(blocked_id);
CREATE INDEX IF NOT EXISTS users_discovery_idx ON users(account_status, profile_visible, updated_at DESC);
`;

let schemaReady: Promise<void> | null = null;

/** Creates every table and index once per process. Safe to call on every request. */
export function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = pool
      .query(SCHEMA_SQL)
      .then(() => undefined)
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  return schemaReady;
}
