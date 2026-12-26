import { randomUUID } from 'node:crypto';
import type { User } from './store.js';
import { db } from './store.js';
import { all, one, run, tx } from './pg.js';
import { isProfilePhotoRef, managedPhotoId } from './profilePhotoRefs.js';
import { isAdult } from '../services/eligibility.js';

/**
 * Profile photos live in Postgres as BYTEA next to the row that owns them, so
 * a backup of the database is a backup of the photos. Moving them to object
 * storage is a separate step and only changes this module.
 */
type Entry = { retain: string } | { jpeg: Buffer };
type Asset = { user_id: string; content: Uint8Array };
type VisibleUser = User & { profileVisible?: boolean };

export async function replaceProfilePhotos(userId: string, entries: Entry[]): Promise<string[]> {
  // One transaction on one connection: the new image bytes, the photo rows and
  // the avatar column all commit together, so a failure can never leave the
  // profile pointing at bytes that were rolled back.
  return tx(async (q) => {
    const current = await one<{ avatar: string | null; account_status: string | null }>(
      'SELECT avatar, account_status FROM users WHERE id = ?',
      [userId],
      q
    );
    if (!current) throw new Error('Profile not found');
    if (current.account_status && current.account_status !== 'active') {
      throw Object.assign(new Error('This profile cannot be updated.'), { status: 409 });
    }
    const existing = new Set(
      (await all<{ url: string }>(
        'SELECT url FROM profile_photos WHERE user_id = ? ORDER BY display_order ASC',
        [userId],
        q
      )).map((row) => row.url).filter(isProfilePhotoRef)
    );
    const kept = new Set<string>();
    const now = new Date().toISOString();

    const photos: string[] = [];
    for (const input of entries) {
      if ('retain' in input) {
        if (!existing.has(input.retain) || kept.has(input.retain)) {
          throw Object.assign(new Error('A saved photo is no longer on your profile. Reload and try again.'), { status: 409 });
        }
        kept.add(input.retain);
        photos.push(input.retain);
        continue;
      }
      const id = randomUUID();
      await run(
        'INSERT INTO profile_photo_assets (id, user_id, content, created_at) VALUES (?, ?, ?, ?)',
        [id, userId, input.jpeg, now],
        q
      );
      photos.push(`/api/profile/photos/${id}/content`);
    }

    await db.writeUserPhotos(userId, photos, q);
    const activeIds = new Set(photos.map(managedPhotoId));
    const stale = await all<{ id: string }>('SELECT id FROM profile_photo_assets WHERE user_id = ?', [userId], q);
    for (const { id } of stale) {
      if (!activeIds.has(String(id))) {
        await run('DELETE FROM profile_photo_assets WHERE user_id = ? AND id = ?', [userId, id], q);
      }
    }
    return photos;
  });
}

export async function readProfilePhoto(viewerId: string, assetId: string): Promise<Uint8Array | null> {
  // Don't load the image bytes until after the visibility/relationship decision.
  const row = await one<Pick<Asset, 'user_id'>>('SELECT user_id FROM profile_photo_assets WHERE id = ?', [assetId]);
  if (!row) return null;
  const owner = (await db.findUserById(row.user_id)) as VisibleUser | undefined;
  const ref = `/api/profile/photos/${assetId}/content`;
  if (!owner || owner.accountStatus !== 'active' || !owner.photos.includes(ref)) return null;
  if (owner.id !== viewerId) {
    const blocked = await one(
      `SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
      [viewerId, owner.id, owner.id, viewerId]
    );
    if (blocked) return null;

    const existingMatch = await one(
      `SELECT 1 FROM matches WHERE status = 'active' AND
        ((user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?))`,
      [viewerId, owner.id, owner.id, viewerId]
    );
    if (!existingMatch) {
      // Apply the same eligibility and visibility gate as discovery (without
      // guessing distances here or revoking avatars in existing chats).
      if (owner.profileVisible === false) return null;
      if (!isAdult(owner.dateOfBirth)) return null;
    }
  }
  const asset = await one<Pick<Asset, 'content'>>('SELECT content FROM profile_photo_assets WHERE id = ?', [assetId]);
  return asset?.content ?? null;
}
