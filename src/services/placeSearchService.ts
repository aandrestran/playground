import type { GeoLocation, LocationCategory, PlaceSearchResponse } from '@/types/terra';
import {
  TERRA_USER_AGENT,
  aggregatePlaceSearch,
  canonicalSearchQueryString,
  createJsonFetcher,
  normalizeSearchQuery,
  sanitizeImageUrl,
} from '../../api/_lib/placeCore.js';
import { jsonNumber, optionalString, record } from '../../api/_lib/json.js';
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

const CATEGORIES: readonly LocationCategory[] = ['city', 'landmark', 'spaceport', 'natural', 'region', 'country'];
const SOURCES = ['curated', 'remote', 'coordinates'] as const;

/** A trimmed, non-blank string cut to `maxLen` characters, or undefined. */
function boundedString(raw: unknown, maxLen: number): string | undefined {
  return optionalString(raw)?.slice(0, maxLen);
}

/** Up to `maxItems` strings of at most 120 characters, or undefined when there are none. */
function boundedStrings(raw: unknown, maxItems: number): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .map((item) => boundedString(item, 120))
    .filter((item) => item !== undefined)
    .slice(0, maxItems);
  return out.length > 0 ? out : undefined;
}

/**
 * A GeoLocation rebuilt from untrusted JSON, a search result or an entry saved in local storage:
 * only known fields, each type-checked and bounded (drops non-positive or non-finite
 * cameraDistance and population, non-array highlights and aliases, unsafe thumbnail URLs and any
 * other property). Null without a usable id, name, category and coordinates.
 */
export function readGeoLocation(raw: unknown): GeoLocation | null {
  const r = record(raw);
  if (!r) return null;
  const lat = jsonNumber(r.lat);
  const lon = jsonNumber(r.lon);
  if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const id = boundedString(r.id, 160);
  const name = boundedString(r.name, 160);
  const category = CATEGORIES.find((c) => c === r.category);
  if (!id || !name || !category) return null;

  const loc: GeoLocation = {
    id,
    name,
    country: typeof r.country === 'string' ? r.country.trim().slice(0, 120) : '',
    region: typeof r.region === 'string' ? r.region.trim().slice(0, 120) : '',
    category,
    lat,
    lon,
    elevationM: jsonNumber(r.elevationM),
    summary: typeof r.summary === 'string' ? r.summary.trim().slice(0, 320) : '',
  };

  const countryCode =
    typeof r.countryCode === 'string' && /^[A-Za-z]{2}$/.test(r.countryCode.trim())
      ? r.countryCode.trim().toUpperCase()
      : undefined;
  const admin1 = boundedString(r.admin1, 120);
  const cameraDistance = jsonNumber(r.cameraDistance);
  const wikiTitle = boundedString(r.wikiTitle, 200);
  const wikidataId =
    typeof r.wikidataId === 'string' && /^Q\d{1,12}$/.test(r.wikidataId.trim())
      ? r.wikidataId.trim()
      : undefined;
  const thumbnailUrl = sanitizeImageUrl(r.thumbnailUrl, 330);
  const population = jsonNumber(r.population);
  const timezone = boundedString(r.timezone, 80);
  const aliases = boundedStrings(r.aliases, 8);
  const highlights = boundedStrings(r.highlights, 6);
  const source = SOURCES.find((s) => s === r.source);

  if (countryCode) loc.countryCode = countryCode;
  if (admin1) loc.admin1 = admin1;
  if (cameraDistance !== null && cameraDistance > 0) loc.cameraDistance = cameraDistance;
  if (wikiTitle) loc.wikiTitle = wikiTitle;
  if (wikidataId) loc.wikidataId = wikidataId;
  if (thumbnailUrl) loc.thumbnailUrl = thumbnailUrl;
  if (population !== null && population > 0) loc.population = Math.round(population);
  if (timezone) loc.timezone = timezone;
  if (aliases) loc.aliases = aliases;
  if (highlights) loc.highlights = highlights;
  if (source) loc.source = source;

  return loc;
}

/** A place from the search route or the direct fallback, marked as a remote result. */
export function sanitizeRemoteLocation(raw: unknown): GeoLocation | null {
  const loc = readGeoLocation(raw);
  return loc && { ...loc, source: 'remote' };
}

function readSearchResponse(raw: unknown, query: string): PlaceSearchResponse | null {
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
  const proxied = readSearchResponse(await proxyFetch(`${SAME_ORIGIN_URL}${canonicalSearchQueryString(normalized)}`), normalized);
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
  const parsed = readSearchResponse(response, normalized);
  if (parsed) cache.set(normalized, parsed, parsed.partial ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS);
  return parsed;
}
