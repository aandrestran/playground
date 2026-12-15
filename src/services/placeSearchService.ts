import type { GeoLocation, LocationCategory, PlaceSearchResponse } from '@/types/terra';
import {
  TERRA_USER_AGENT,
  aggregatePlaceSearch,
  canonicalSearchQueryString,
  createJsonFetcher,
  normalizeSearchQuery,
  sanitizeImageUrl,
} from '../../api/_lib/placeCore.js';
import { LruCache } from './lruCache';

export { normalizeSearchQuery };

const SAME_ORIGIN_URL = '/api/place-search';
const PROXY_TIMEOUT_MS = 6000;
const DIRECT_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 30 * 60 * 1000;
const PARTIAL_CACHE_TTL_MS = 2 * 60 * 1000;

const cache = new LruCache<PlaceSearchResponse>(60);

/** Test hook: drops all cached search responses. */
export function clearPlaceSearchCache(): void {
  cache.clear();
}

const VALID_CATEGORIES: ReadonlySet<LocationCategory> = new Set<LocationCategory>([
  'city',
  'landmark',
  'spaceport',
  'natural',
  'region',
  'country',
]);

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
    .map((item) => optionalString(item, 120))
    .filter((item): item is string => Boolean(item))
    .slice(0, maxItems);
  return out.length > 0 ? out : undefined;
}

/**
 * Defensive re-validation of a remote GeoLocation: builds an allowlisted object from
 * strictly type-checked fields (drops malformed rows, non-finite/non-positive cameraDistance,
 * non-array highlights/aliases, unsafe thumbnail URLs, and arbitrary extra properties).
 */
export function sanitizeRemoteLocation(raw: unknown): GeoLocation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const lat = finiteNumber(r.lat);
  const lon = finiteNumber(r.lon);
  if (lat === undefined || lon === undefined) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const id = optionalString(r.id, 160);
  const name = optionalString(r.name, 160);
  const category =
    typeof r.category === 'string' && VALID_CATEGORIES.has(r.category as LocationCategory)
      ? (r.category as LocationCategory)
      : null;
  if (!id || !name || !category) return null;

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
    source: 'remote',
  };

  const countryCode =
    typeof r.countryCode === 'string' && /^[A-Za-z]{2}$/.test(r.countryCode.trim())
      ? r.countryCode.trim().toUpperCase()
      : undefined;
  const admin1 = optionalString(r.admin1, 120);
  const cameraDistance = finiteNumber(r.cameraDistance);
  const wikiTitle = optionalString(r.wikiTitle, 200);
  const wikidataId =
    typeof r.wikidataId === 'string' && /^Q\d{1,12}$/.test(r.wikidataId.trim())
      ? r.wikidataId.trim()
      : undefined;
  const thumbnailUrl = sanitizeImageUrl(r.thumbnailUrl, 330);
  const population = finiteNumber(r.population);
  const timezone = optionalString(r.timezone, 80);
  const aliases = optionalStringArray(r.aliases, 8);
  const highlights = optionalStringArray(r.highlights, 6);

  if (countryCode) loc.countryCode = countryCode;
  if (admin1) loc.admin1 = admin1;
  if (cameraDistance !== undefined && cameraDistance > 0) loc.cameraDistance = cameraDistance;
  if (wikiTitle) loc.wikiTitle = wikiTitle;
  if (wikidataId) loc.wikidataId = wikidataId;
  if (thumbnailUrl) loc.thumbnailUrl = thumbnailUrl;
  if (population !== undefined && population > 0) loc.population = Math.round(population);
  if (timezone) loc.timezone = timezone;
  if (aliases) loc.aliases = aliases;
  if (highlights) loc.highlights = highlights;

  return loc;
}

function parseResponse(raw: unknown, query: string): PlaceSearchResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.results)) return null;
  const results = r.results.map(sanitizeRemoteLocation).filter((l): l is GeoLocation => l !== null);
  const response: PlaceSearchResponse = {
    query,
    results,
    fetchedAtIso: typeof r.fetchedAtIso === 'string' ? r.fetchedAtIso : new Date().toISOString(),
  };
  if (r.partial === true) response.partial = true;
  return response;
}

/**
 * Global place search (Open-Meteo Geocoding + Wikipedia geo-articles).
 * `/api/place-search` first (edge-cached), then direct CORS fallback to the same upstreams.
 * Resolves `null` for invalid queries (outside 2..80 chars), aborts, or when every source is unreachable
 * (offline); an empty `results` array means "searched, nothing found". Results are LRU-cached per query.
 */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceSearchResponse | null> {
  const normalized = normalizeSearchQuery(query);
  if (!normalized || signal?.aborted) return null;

  const cached = cache.get(normalized);
  if (cached) return cached;

  const proxyFetch = createJsonFetcher({ timeoutMs: PROXY_TIMEOUT_MS, signal });
  const proxied = parseResponse(await proxyFetch(`${SAME_ORIGIN_URL}${canonicalSearchQueryString(normalized)}`), normalized);
  if (signal?.aborted) return null;
  if (proxied) {
    cache.set(normalized, proxied, proxied.partial ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS);
    return proxied;
  }

  // Direct browser fallback (static hosting without /api, or proxy timeout): anonymous CORS via origin=*.
  const directFetch = createJsonFetcher({
    timeoutMs: DIRECT_TIMEOUT_MS,
    signal,
    wikimediaHeaders: { 'Api-User-Agent': TERRA_USER_AGENT },
  });
  const { response, failed } = await aggregatePlaceSearch(normalized, directFetch, { cors: true });
  if (signal?.aborted || failed) return null;
  const parsed = parseResponse(response, normalized);
  if (parsed) cache.set(normalized, parsed, parsed.partial ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS);
  return parsed;
}
