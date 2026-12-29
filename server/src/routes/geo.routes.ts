import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { WindowCounter } from '../lib/rateLimit.js';

/**
 * Place lookup for the manual-location screens.
 *
 * Those screens used to offer a fixed list of ten cities, so a user anywhere
 * else had no way to set a location at all: the search box only filtered that
 * list, and a name outside it (or a PIN code) found nothing.
 *
 * This proxies OpenStreetMap's Nominatim, which needs no key and no card,
 * answers city names and PIN codes alike, and is cached per query so a repeat
 * search never leaves the process. A failed lookup returns an empty list rather
 * than an error, because the client keeps its built-in city list and can still
 * finish onboarding from it.
 */

const router = Router();

const SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
const UPSTREAM_TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const MAX_QUERY_LENGTH = 80;
const MAX_RESULTS = 6;
const SEARCHES_PER_MINUTE = 20;

export interface Place {
  name: string;
  latitude: number;
  longitude: number;
}

const searches = new WindowCounter(60_000, 5_000);
const cache = new Map<string, { at: number; places: Place[] }>();

function readCache(key: string): Place[] | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.places;
}

function writeCache(key: string, places: Place[]): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), places });
}

/**
 * A short "Patna, Bihar, India" label. Nominatim's display_name is a full
 * address ("Patna, Patna Rural, Patna, Bihar, 800001, India"), which is too long
 * for a list row, so the label is built from the address parts instead.
 */
function labelFor(address: Record<string, unknown> | undefined, displayName: string): string {
  if (address && typeof address === 'object') {
    const locality = [address.city, address.town, address.village, address.municipality,
      address.suburb, address.county, address.state_district]
      .find((value) => typeof value === 'string' && value.trim()) as string | undefined;
    const state = typeof address.state === 'string' ? address.state : '';
    const country = typeof address.country === 'string' ? address.country : '';
    const parts = [...new Set([locality, state, country].filter((part): part is string => Boolean(part && part.trim())).map((part) => part.trim()))];
    if (parts.length) return parts.join(', ');
  }
  return displayName.split(',').slice(0, 3).map((part) => part.trim()).filter(Boolean).join(', ');
}

async function searchPlaces(query: string): Promise<Place[]> {
  // A six-digit query is an Indian PIN code; without the country the same digits
  // also match postal codes abroad and outrank the intended place.
  const upstreamQuery = /^\d{6}$/.test(query) ? `${query}, India` : query;
  const url = `${SEARCH_URL}?format=jsonv2&addressdetails=1&limit=${MAX_RESULTS}`
    + `&accept-language=en&q=${encodeURIComponent(upstreamQuery)}`;
  const response = await fetch(url, {
    headers: {
      // Nominatim's usage policy asks for an identifying User-Agent.
      'User-Agent': 'VibeMatch/1.0 (place search; https://github.com/thegkc77-afk/social_discovery_app)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Nominatim answered ${response.status}`);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) return [];

  const places: Place[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const latitude = Number((row as any)?.lat);
    const longitude = Number((row as any)?.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
        || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const name = labelFor((row as any)?.address, String((row as any)?.display_name ?? '')).slice(0, 100);
    if (!name) continue;
    const key = `${name.toLowerCase()}|${latitude.toFixed(3)}|${longitude.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({ name, latitude, longitude });
  }
  return places;
}

router.get('/search', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });

  const raw = typeof req.query.q === 'string' ? req.query.q : '';
  const query = raw.trim().replace(/\s+/g, ' ');
  if (query.length < 2 || query.length > MAX_QUERY_LENGTH) {
    return res.status(400).json({ success: false, message: 'Type at least two characters of a city or a PIN code.' });
  }

  const hits = searches.add(req.user.id);
  if (hits.length > SEARCHES_PER_MINUTE) {
    const retryAfterSeconds = Math.max(1, Math.ceil((hits[0] + 60_000 - Date.now()) / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      success: false,
      message: 'Too many searches. Wait a moment and try again.',
      retryAfterSeconds,
    });
  }

  const key = query.toLowerCase();
  const cached = readCache(key);
  if (cached) return res.json({ success: true, data: cached });

  try {
    const places = await searchPlaces(query);
    writeCache(key, places);
    return res.json({ success: true, data: places });
  } catch (error) {
    console.warn('[Geo] Place search failed:', error instanceof Error ? error.message : error);
    return res.json({ success: true, data: [], degraded: true });
  }
});

export default router;
