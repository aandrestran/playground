import { foldText } from '@/data/locations';
import { haversineDistanceKm } from '@/engine/math/geo';
import { sanitizeImageUrl } from '@/services/placeDetailsService';
import type { GeoLocation, LocationCategory } from '@/types/terra';

export const RECENT_SEARCHES_KEY = 'terra:recent-searches:v1';
export const MAX_RECENT_SEARCHES = 6;

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const VALID_CATEGORIES = new Set<LocationCategory>([
  'city',
  'landmark',
  'spaceport',
  'natural',
  'region',
  'country',
]);

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalString(value: unknown, maxLen = 240): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function optionalStringArray(value: unknown, maxItems = 8): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .map((v) => optionalString(v, 120))
    .filter((v): v is string => Boolean(v))
    .slice(0, maxItems);
  return out.length > 0 ? out : undefined;
}

/** Validates and re-sanitizes a persisted GeoLocation entry (guards against corrupt or tampered storage). */
export function sanitizeRecentLocation(raw: unknown): GeoLocation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = optionalString(r.id, 160);
  const name = optionalString(r.name, 160);
  const lat = finiteNumber(r.lat);
  const lon = finiteNumber(r.lon);
  const category = typeof r.category === 'string' && VALID_CATEGORIES.has(r.category as LocationCategory)
    ? (r.category as LocationCategory)
    : null;

  if (!id || !name || !category) return null;
  if (lat === undefined || lon === undefined) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  const loc: GeoLocation = {
    id,
    name,
    country: typeof r.country === 'string' ? r.country.trim().slice(0, 120) : '',
    region: typeof r.region === 'string' ? r.region.trim().slice(0, 120) : '',
    category,
    lat,
    lon,
    elevationM: finiteNumber(r.elevationM) ?? null,
    summary: typeof r.summary === 'string' ? r.summary.trim().slice(0, 320) : '',
  };

  const countryCode =
    typeof r.countryCode === 'string' && /^[A-Za-z]{2}$/.test(r.countryCode.trim())
      ? r.countryCode.trim().toUpperCase()
      : undefined;
  const admin1 = optionalString(r.admin1, 120);
  const cameraDistance = finiteNumber(r.cameraDistance);
  const wikiTitle = optionalString(r.wikiTitle, 200);
  const wikidataId =
    typeof r.wikidataId === 'string' && /^Q\d+$/.test(r.wikidataId.trim()) ? r.wikidataId.trim() : undefined;
  const thumbnailUrl = sanitizeImageUrl(r.thumbnailUrl, 330);
  const population = finiteNumber(r.population);
  const timezone = optionalString(r.timezone, 80);
  const aliases = optionalStringArray(r.aliases);
  const highlights = optionalStringArray(r.highlights, 6);
  const source =
    r.source === 'curated' || r.source === 'remote' || r.source === 'coordinates' ? r.source : undefined;

  if (countryCode) loc.countryCode = countryCode;
  if (admin1) loc.admin1 = admin1;
  if (cameraDistance !== undefined && cameraDistance > 0) loc.cameraDistance = cameraDistance;
  if (wikiTitle) loc.wikiTitle = wikiTitle;
  if (wikidataId) loc.wikidataId = wikidataId;
  if (thumbnailUrl) loc.thumbnailUrl = thumbnailUrl;
  if (population !== undefined && population >= 0) loc.population = population;
  if (timezone) loc.timezone = timezone;
  if (aliases) loc.aliases = aliases;
  if (highlights) loc.highlights = highlights;
  if (source) loc.source = source;

  return loc;
}

function isSameRecent(a: GeoLocation, b: GeoLocation): boolean {
  if (a.id === b.id) return true;
  if (a.wikiTitle && b.wikiTitle && foldText(a.wikiTitle) === foldText(b.wikiTitle)) return true;
  if (a.wikidataId && b.wikidataId && a.wikidataId === b.wikidataId) return true;
  const fa = foldText(a.name);
  const fb = foldText(b.name);
  if (fa && fb && fa === fb && haversineDistanceKm(a.lat, a.lon, b.lat, b.lon) <= 25) {
    return true;
  }
  return false;
}

/** Loads up to MAX_RECENT_SEARCHES sanitized GeoLocation entries from storage (safe on private mode / corrupt JSON). */
export function loadRecentSearches(storage: StorageLike | null = getDefaultStorage()): GeoLocation[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: GeoLocation[] = [];
    for (const entry of parsed) {
      const clean = sanitizeRecentLocation(entry);
      if (!clean) continue;
      if (out.some((existing) => isSameRecent(existing, clean))) continue;
      out.push(clean);
      if (out.length >= MAX_RECENT_SEARCHES) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Prepends a location, deduplicating & capping to MAX_RECENT_SEARCHES, and persists safely to storage. */
export function addRecentSearch(
  location: GeoLocation,
  existing?: GeoLocation[],
  storage: StorageLike | null = getDefaultStorage(),
): GeoLocation[] {
  const clean = sanitizeRecentLocation(location);
  const current = existing ?? loadRecentSearches(storage);
  if (!clean) return current.slice(0, MAX_RECENT_SEARCHES);

  const next = [clean, ...current.filter((item) => !isSameRecent(item, clean))].slice(0, MAX_RECENT_SEARCHES);
  if (storage) {
    try {
      storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Ignore QuotaExceededError / SecurityError in private browsing.
    }
  }
  return next;
}

/** Clears all persisted recent searches safely. */
export function clearRecentSearches(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}
