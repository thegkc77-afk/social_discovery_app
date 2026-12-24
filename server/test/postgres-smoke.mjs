// Local verification of the Postgres schema and the riskiest statements the
// store now issues, using PGlite (real Postgres compiled to WASM) so this can
// run without a Neon account. Not part of the build.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { toPg } from '../dist/db/pg.js';

const src = readFileSync(new URL('../src/db/schema.ts', import.meta.url), 'utf8');
const start = src.indexOf('const SCHEMA_SQL = `') + 'const SCHEMA_SQL = `'.length;
const sql = src.slice(start, src.lastIndexOf('`'));

const db = new PGlite();
const q = { query: async (text, values) => { const r = await db.query(text, values); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; } };
const run = async (text, values = []) => (await q.query(toPg(text), values)).rowCount;
const one = async (text, values = []) => (await q.query(toPg(text), values)).rows[0];
const all = async (text, values = []) => (await q.query(toPg(text), values)).rows;

const checks = [];
const check = (name, ok, extra = '') => checks.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

await db.exec(sql);
check('schema creates all tables', true);

const now = new Date().toISOString();
await run(
  `INSERT INTO users (id, name, email, phone, password_hash, date_of_birth, gender, bio, occupation, education,
    relationship_goal, avatar, is_verified, account_status, two_factor_enabled, phone_verified, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ['u1', 'Gautam', 'g@example.com', null, 'hash', '2007-12-10', 'male', '', '', '', '', '', 0, 'active', 0, 0, now, now]
);
check('users insert', (await all('SELECT id FROM users', [])).length === 1);

const byEmail = await one('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', ['G@example.com']);
check('email lookup is case-insensitive', byEmail?.id === 'u1');

await run('INSERT INTO profile_photos (id, user_id, url, display_order, created_at) VALUES (?, ?, ?, ?, ?)', ['p1', 'u1', 'https://x/y.jpg', 0, now]);
await run('INSERT INTO user_interests (user_id, interest) VALUES (?, ?)', ['u1', 'music']);
await run('INSERT INTO user_intents (user_id, intent) VALUES (?, ?)', ['u1', 'dating']);
await run(
  `INSERT INTO user_locations (user_id, name, latitude, longitude, updated_at, source) VALUES (?, ?, ?, ?, ?, ?)
   ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, latitude = excluded.latitude,
     longitude = excluded.longitude, updated_at = excluded.updated_at, source = excluded.source`,
  ['u1', 'Patna', 25.6, 85.1, now, 'manual']
);
await run(
  `INSERT INTO user_locations (user_id, name, latitude, longitude, updated_at, source) VALUES (?, ?, ?, ?, ?, ?)
   ON CONFLICT(user_id) DO UPDATE SET name = excluded.name`,
  ['u1', 'Patna2', 25.6, 85.1, now, 'manual']
);
check('location upsert', (await one('SELECT name FROM user_locations WHERE user_id = ?', ['u1'])).name === 'Patna2');

await run('INSERT INTO otps (id, phone, otp, expires_at, verified, attempts, created_at) VALUES (?, ?, ?, ?, 0, 0, ?)', ['o1', 'g@example.com', 'abc', now, now]);
check('otp insert + select', Boolean(await one('SELECT * FROM otps WHERE phone = ? AND verified = 0 ORDER BY created_at DESC LIMIT 1', ['g@example.com'])));

const nullVisible = await run(
  `UPDATE users SET profile_visible = COALESCE(?::int, profile_visible),
     discovery_radius_km = COALESCE(?::int, discovery_radius_km) WHERE id = ?`,
  [null, 10, 'u1']
);
check('discovery prefs with null cast', nullVisible === 1 && (await one('SELECT discovery_radius_km FROM users WHERE id = ?', ['u1'])).discovery_radius_km === 10);

await run('INSERT INTO users (id, name, password_hash, account_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', ['u2', 'Sunny', 'h', 'active', now, now]);
const feed = await all(
  `SELECT p.* FROM posts p JOIN users u ON p.user_id = u.id
   WHERE u.account_status = 'active' AND u.profile_visible = 1
     AND (?::text IS NULL OR p.user_id NOT IN (
       SELECT blocked_id FROM blocks WHERE blocker_id = ?
       UNION
       SELECT blocker_id FROM blocks WHERE blocked_id = ?
     ))
   ORDER BY p.created_at DESC LIMIT 30`,
  [null, null, null]
);
check('feed query with null viewer', Array.isArray(feed));

await run('INSERT INTO matches (id, user_a_id, user_b_id, topic, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', ['m1', 'u1', 'u2', 'General', 'active', now]);
await run('INSERT INTO messages (id, match_id, sender_id, content, created_at, client_message_id) VALUES (?, ?, ?, ?, ?, ?)', ['msg1', 'm1', 'u1', 'hi', now, 'client-1']);
await run('INSERT INTO messages (id, match_id, sender_id, content, created_at, client_message_id) VALUES (?, ?, ?, ?, ?, ?)', ['msg2', 'm1', 'u1', 'hi2', now, null]);
const msgs = await all('SELECT * FROM messages WHERE match_id = ? ORDER BY created_at DESC, seq DESC LIMIT ?', ['m1', 10]);
check('message ordering by seq', msgs.length === 2 && msgs[0].id === 'msg2');
let dupBlocked = false;
try {
  await run('INSERT INTO messages (id, match_id, sender_id, content, created_at, client_message_id) VALUES (?, ?, ?, ?, ?, ?)', ['msg3', 'm1', 'u1', 'hi', now, 'client-1']);
} catch { dupBlocked = true; }
check('client message id is unique per sender', dupBlocked);

await run('INSERT INTO blocks (id, blocker_id, blocked_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', ['b1', 'u1', 'u2', now]);
await run('INSERT INTO blocks (id, blocker_id, blocked_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', ['b2', 'u1', 'u2', now]);
check('double block is a no-op', (await all('SELECT 1 FROM blocks', [])).length === 1);

const proposal = await one(
  `INSERT INTO meet_proposals (id, match_id, proposed_by, recipient_id, place, date, time, note, status, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ['mp1', 'm1', 'u1', 'u2', 'Cafe', '2026-12-25', '18:00', '', 'PENDING', now]
);
check('meet proposal returning', proposal?.id === 'mp1');
const updatedProposal = await one(
  `UPDATE meet_proposals SET status = ? WHERE id = ? AND match_id = ? AND recipient_id = ? AND status = 'PENDING' RETURNING *`,
  ['ACCEPTED', 'mp1', 'm1', 'u2']
);
check('meet proposal update returning', updatedProposal?.status === 'ACCEPTED');

await run(
  `INSERT INTO push_tokens (id, user_id, token, platform, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
   ON CONFLICT(user_id, token) DO UPDATE SET platform = excluded.platform, updated_at = excluded.updated_at`,
  ['pt1', 'u1', 'tok', 'ios', now, now]
);
await run(
  `INSERT INTO push_tokens (id, user_id, token, platform, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
   ON CONFLICT(user_id, token) DO UPDATE SET platform = excluded.platform, updated_at = excluded.updated_at`,
  ['pt2', 'u1', 'tok', 'android', now, now]
);
check('push token upsert', (await all('SELECT * FROM push_tokens WHERE user_id = ?', ['u1'])).length === 1);

await run(
  `INSERT INTO notification_prefs (user_id, new_matches, new_messages, talk_now, updated_at) VALUES (?, ?, ?, ?, ?)
   ON CONFLICT(user_id) DO UPDATE SET new_matches = excluded.new_matches, updated_at = excluded.updated_at`,
  ['u1', 1, 1, 1, now]
);
check('notification prefs upsert', Boolean(await one('SELECT 1 FROM notification_prefs WHERE user_id = ?', ['u1'])));

await run('INSERT INTO profile_photo_assets (id, user_id, content, created_at) VALUES (?, ?, ?, ?)', ['a1', 'u1', Buffer.from([1, 2, 3]), now]);
const asset = await one('SELECT content FROM profile_photo_assets WHERE id = ?', ['a1']);
check('photo bytea round-trip', asset?.content?.length === 3);

const cascade = await run('DELETE FROM users WHERE id = ?', ['u1']);
check('delete user cascades', cascade === 1 && (await all('SELECT 1 FROM profile_photos', [])).length === 0 && (await all('SELECT 1 FROM messages', [])).length === 0);

console.log(checks.join('\n'));
const failed = checks.filter((c) => c.startsWith('FAIL'));
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
