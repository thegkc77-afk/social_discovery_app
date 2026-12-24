#!/usr/bin/env node
/**
 * Seed demo profiles for VibeMatch.
 *
 *   node scripts/seed-demo-profiles.mjs            # seed/refresh every demo profile
 *   node scripts/seed-demo-profiles.mjs --limit 20 # only the first 20 rows
 *   node scripts/seed-demo-profiles.mjs --delete   # remove every demo profile
 *
 * Every row this script writes is flagged `users.is_demo = true` and has an id
 * starting with `demo-`, so the whole set comes out with one statement:
 *
 *   DELETE FROM users WHERE is_demo;
 *
 * (Photos, interests, intents and locations cascade from the user row.)
 *
 * Safe to run twice: ids are derived from the profile key, so a second run
 * updates the same rows instead of adding duplicates.
 *
 * Photos live in Postgres next to the row that owns them, exactly like a photo
 * uploaded from the app (profile_photo_assets + profile_photos), so the app
 * serves them from /api/profile/photos/<id>/content with the same visibility
 * rules. A profile with a single source photo gets a second, tighter crop of
 * the same person, because onboarding counts two photos as "photos done".
 *
 * Source photos are Pexels (Pexels licence: free for commercial use, no
 * attribution required). URLs are pinned in demo-profiles.json; downloaded
 * bytes are cached so a re-run does not hit the network again.
 */
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import sharp from 'sharp';
import bcrypt from 'bcryptjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const LIMIT = Number(value('--limit', '0')) || 0;
const OFFSET = Number(value('--offset', '0')) || 0;
const DELETE_ONLY = flag('--delete');
const CACHE_DIR = value('--cache', path.join(here, '.demo-photo-cache'));
const DEFAULT_MANIFEST = [
  path.join(here, 'demo-profiles.json'),
  path.join(here, '..', '..', 'demo-profiles.json'),
].find((candidate) => existsSync(candidate)) ?? path.join(here, 'demo-profiles.json');
const MANIFEST = value('--manifest', DEFAULT_MANIFEST);

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
if (!DATABASE_URL) {
  console.error('DATABASE_URL is not set. Export it (Neon connection string) before running.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: /neon\.tech|supabase\.co|render\.com/i.test(DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
  max: 4,
});

/** Stable UUID-shaped id so re-runs update instead of duplicating. */
function stableId(...parts) {
  const h = createHash('sha256').update(parts.join(':')).digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function ensureDemoColumn() {
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query('CREATE INDEX IF NOT EXISTS users_is_demo_idx ON users(is_demo) WHERE is_demo');
}

async function photoBytes(url) {
  const key = createHash('sha256').update(url).digest('hex');
  const file = path.join(CACHE_DIR, `${key}.jpg`);
  try {
    await access(file);
    return await readFile(file);
  } catch {}
  const res = await fetch(url, { headers: { 'user-agent': 'VibeMatchDemoSeed/1.0' } });
  if (!res.ok) throw new Error(`photo download failed ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(file, buf);
  return buf;
}

/** Same normalisation the app applies to an uploaded photo: auto-orient, cap at 1440, JPEG q85. */
function normalise(buf) {
  return sharp(buf, { failOn: 'warning' })
    .rotate()
    .resize(1440, 1440, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
}

/** Second photo for a one-photo profile: a square head-and-shoulders crop of the same person. */
function cropPortrait(buf) {
  return sharp(buf, { failOn: 'warning' })
    .rotate()
    .resize({ width: 900 })
    .toBuffer()
    .then((resized) =>
      sharp(resized)
        .metadata()
        .then(({ width = 900, height = 1200 }) => {
          const side = Math.min(width, Math.floor(height * 0.72));
          return sharp(resized)
            .extract({ left: Math.floor((width - side) / 2), top: Math.floor(height * 0.04), width: side, height: side })
            .resize(900, 900, { fit: 'cover' })
            .jpeg({ quality: 85 })
            .toBuffer();
        })
    );
}

async function upsertProfile(row, index, passwordHash) {
  const userId = row.id;
  const now = Date.now();
  // Stagger updated_at a little so discovery ordering is not a hard tie.
  const seen = new Date(now - index * 60_000).toISOString();
  const createdAt = new Date(now - (30 + (index % 60)) * 86_400_000).toISOString();

  await pool.query(
    `INSERT INTO users (id, name, email, phone, password_hash, date_of_birth, gender, bio, occupation,
       education, relationship_goal, avatar, is_verified, account_status, verification_status,
       two_factor_enabled, phone_verified, profile_visible, discovery_radius_km,
       onboarding_finished_at, terms_version, terms_accepted_at, created_at, updated_at, is_demo)
     VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,'','','',$8,0,'active','unverified',0,0,1,50,$9,NULL,NULL,$10,$11,TRUE)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, email = EXCLUDED.email, date_of_birth = EXCLUDED.date_of_birth,
       gender = EXCLUDED.gender, bio = EXCLUDED.bio, avatar = EXCLUDED.avatar,
       account_status = 'active', profile_visible = 1, discovery_radius_km = 50,
       onboarding_finished_at = EXCLUDED.onboarding_finished_at,
       updated_at = EXCLUDED.updated_at, is_demo = TRUE`,
    [userId, row.name, row.email, passwordHash, row.date_of_birth, row.gender, row.bio, row.avatar, seen, createdAt, seen]
  );

  // Photos: replace the set so a re-run cannot leave strays behind.
  const refs = [];
  for (let slot = 0; slot < row.photos.length; slot += 1) {
    const assetId = stableId('asset', userId, slot);
    const ref = `/api/profile/photos/${assetId}/content`;
    await pool.query(
      `INSERT INTO profile_photo_assets (id, user_id, content, created_at) VALUES ($1,$2,$3,$4)
       ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content`,
      [assetId, userId, row.photos[slot], new Date(now).toISOString()]
    );
    refs.push(ref);
  }
  await pool.query('DELETE FROM profile_photos WHERE user_id = $1', [userId]);
  for (let slot = 0; slot < refs.length; slot += 1) {
    await pool.query(
      'INSERT INTO profile_photos (id, user_id, url, display_order, created_at) VALUES ($1,$2,$3,$4,$5)',
      [stableId('photo', userId, slot), userId, refs[slot], slot, new Date(now).toISOString()]
    );
  }
  await pool.query('UPDATE users SET avatar = $2 WHERE id = $1', [userId, refs[0] ?? '']);
  await pool.query(
    'DELETE FROM profile_photo_assets WHERE user_id = $1 AND id <> ALL($2::text[])',
    [userId, refs.map((r) => r.split('/')[4])]
  );

  await pool.query('DELETE FROM user_interests WHERE user_id = $1', [userId]);
  for (const interest of row.interests) {
    await pool.query('INSERT INTO user_interests (user_id, interest) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, interest]);
  }
  await pool.query('DELETE FROM user_intents WHERE user_id = $1', [userId]);
  for (const intent of row.intents) {
    await pool.query('INSERT INTO user_intents (user_id, intent) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, intent]);
  }

  await pool.query(
    `INSERT INTO user_locations (user_id, name, latitude, longitude, source, updated_at)
     VALUES ($1,$2,$3,$4,'manual',$5)
     ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, latitude = EXCLUDED.latitude,
       longitude = EXCLUDED.longitude, source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
    [userId, `${row.area}, ${row.city}`, row.latitude, row.longitude, new Date(now).toISOString()]
  );

  return refs.length;
}

async function main() {
  await ensureDemoColumn();

  if (DELETE_ONLY) {
    const { rowCount } = await pool.query('DELETE FROM users WHERE is_demo');
    console.log(`deleted ${rowCount} demo profiles`);
    await pool.end();
    return;
  }

  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const rows = manifest.slice(OFFSET, LIMIT ? OFFSET + LIMIT : undefined);
  await mkdir(CACHE_DIR, { recursive: true });

  const passwordHash = await bcrypt.hash(createHash('sha256').update('demo-profile').digest('hex'), 10);
  let done = 0;
  const failures = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    try {
      const originals = [];
      for (const url of row.photo_urls.slice(0, 2)) {
        originals.push(await normalise(await photoBytes(url)));
      }
      if (originals.length === 0) throw new Error('no photo url');
      const photos = [originals[0]];
      photos.push(originals[1] ?? (await cropPortrait(originals[0])));

      const count = await upsertProfile({ ...row, photos }, i + OFFSET, passwordHash);
      done += 1;
      if (done % 10 === 0) console.log(`  ${done}/${rows.length} profiles written (last: ${row.name}, ${count} photos)`);
    } catch (error) {
      failures.push(`${row.id} ${row.name}: ${error.message}`);
    }
  }

  const { rows: [{ count }] } = await pool.query('SELECT count(*)::int AS count FROM users WHERE is_demo');
  const { rows: [{ photos }] } = await pool.query(
    'SELECT count(*)::int AS photos FROM profile_photo_assets a JOIN users u ON u.id = a.user_id WHERE u.is_demo'
  );
  console.log(`\ndemo profiles in database: ${count}, demo photo assets: ${photos}`);
  if (failures.length) {
    console.log(`failed rows (${failures.length}):`);
    for (const f of failures) console.log('  ' + f);
  }
  await pool.end();
  if (failures.length) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(error);
  await pool.end().catch(() => {});
  process.exit(1);
});
