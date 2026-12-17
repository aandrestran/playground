import { sanitizeImageUrl } from '@/services/placeDetailsService';
import type { GeoLocation, LocationCategory } from '@/types/terra';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const VALID_CATEGORIES = new Set<LocationCategory>([
  'city',
  'landmark',
  'spaceport',
  'natural',
  'region',
  'country',
]);

export function getDefaultStorage(): StorageLike | null {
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
export function sanitizeStoredLocation(raw: unknown): GeoLocation | null {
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

export function loadLocations(
  key: string,
  limit: number,
  isSame: (a: GeoLocation, b: GeoLocation) => boolean,
  storage: StorageLike | null = getDefaultStorage(),
): GeoLocation[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: GeoLocation[] = [];
    for (const entry of parsed) {
      const clean = sanitizeStoredLocation(entry);
      if (!clean) continue;
      if (out.some((existing) => isSame(existing, clean))) continue;
      out.push(clean);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}
