import type {
  GeoLocation,
  NearbyPlace,
  PlaceDetails,
  PlaceDetailsResponse,
  PlacePhoto,
  PlaceQuickFacts,
} from '@/types/terra';
import {
  TERRA_USER_AGENT,
  aggregatePlaceDetails,
  canonicalDetailsQueryString,
  createJsonFetcher,
  normalizeDetailsParams,
  sanitizeImageUrl,
  sanitizeWikipediaUrl,
  type PlaceDetailsParams,
} from '../../api/_lib/placeCore.js';
import { sanitizeHttpsUrl } from '../../api/_lib/http.js';
import { normalizeUtcIso } from '../../api/_lib/json.js';
import { LruCache } from './lruCache';

/** Re-exported strict URL guards for UI consumers (https + host allowlist + Wikimedia standard widths). */
export { sanitizeImageUrl, sanitizeWikipediaUrl };

const SAME_ORIGIN_URL = '/api/place-details';
const PROXY_TIMEOUT_MS = 8000;
const DIRECT_TIMEOUT_MS = 9000;
const CACHE_TTL_MS = 60 * 60 * 1000;
const PARTIAL_CACHE_TTL_MS = 3 * 60 * 1000;

export interface PlaceDetailsRequest {
  /** en.wikipedia title (spaces or underscores). */
  title?: string;
  lat?: number;
  lon?: number;
  /** Wikidata QID, e.g. 'Q1490'. */
  qid?: string;
  /** ISO-3166-1 alpha-2 hint. */
  cc?: string;
}

const cache = new LruCache<PlaceDetailsResponse>(40);

/** Test hook: drops all cached details responses. */
export function clearPlaceDetailsCache(): void {
  cache.clear();
}

/** Builds a details request for a curated/remote/coordinate GeoLocation (title mode when a wikiTitle is known). */
export function placeDetailsRequestFor(loc: GeoLocation): PlaceDetailsRequest {
  const req: PlaceDetailsRequest = { lat: loc.lat, lon: loc.lon };
  if (loc.wikiTitle) req.title = loc.wikiTitle;
  if (loc.wikidataId) req.qid = loc.wikidataId;
  if (loc.countryCode) req.cc = loc.countryCode;
  return req;
}

/** Canonical query string (`?title=..&lat=..`) or `null` when the request is invalid. */
export function placeDetailsQueryString(req: PlaceDetailsRequest): string | null {
  const params = normalizeDetailsParams(req);
  return params ? canonicalDetailsQueryString(params) : null;
}

function finiteNum(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function optStr(val: unknown, max = 2000): string | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  // Never end on half of a surrogate pair: a lone high surrogate renders as "�" and makes encodeURIComponent throw.
  return val.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, '') || undefined;
}

function sanitizePhoto(raw: unknown): PlacePhoto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const thumbUrl = sanitizeImageUrl(r.thumbUrl, 500);
  const fullUrl = sanitizeImageUrl(r.fullUrl, 1280);
  if (!thumbUrl || !fullUrl) return null;
  const photo: PlacePhoto = { thumbUrl, fullUrl };
  const caption = optStr(r.caption, 300);
  const title = optStr(r.title, 300);
  const commonsUrl =
    typeof r.commonsUrl === 'string' && /^https:\/\/(commons\.wikimedia\.org|en\.wikipedia\.org)\/wiki\//.test(r.commonsUrl)
      ? r.commonsUrl
      : undefined;
  if (caption) photo.caption = caption;
  if (title) photo.title = title;
  if (commonsUrl) photo.commonsUrl = commonsUrl;
  return photo;
}

function sanitizeNearby(raw: unknown): NearbyPlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = finiteNum(r.lat);
  const lon = finiteNum(r.lon);
  const title = optStr(r.title, 200);
  const wikiTitle = optStr(r.wikiTitle, 200) ?? title;
  if (lat === undefined || lon === undefined || !title || !wikiTitle) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const place: NearbyPlace = { title, lat, lon, distanceKm: finiteNum(r.distanceKm) ?? 0, wikiTitle };
  const description = optStr(r.description, 200);
  const thumbnailUrl = sanitizeImageUrl(r.thumbnailUrl, 120);
  const countryCode = typeof r.countryCode === 'string' && /^[A-Z]{2}$/.test(r.countryCode) ? r.countryCode : undefined;
  if (description) place.description = description;
  if (thumbnailUrl) place.thumbnailUrl = thumbnailUrl;
  if (countryCode) place.countryCode = countryCode;
  return place;
}

function sanitizeFacts(raw: unknown): PlaceQuickFacts | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const facts: PlaceQuickFacts = {};
  const population = finiteNum(r.population);
  const elevationM = finiteNum(r.elevationM);
  const areaKm2 = finiteNum(r.areaKm2);
  const heightM = finiteNum(r.heightM);
  if (population !== undefined) facts.population = population;
  if (elevationM !== undefined) facts.elevationM = elevationM;
  if (areaKm2 !== undefined) facts.areaKm2 = areaKm2;
  if (heightM !== undefined) facts.heightM = heightM;
  const inceptionYear = optStr(r.inceptionYear, 20);
  if (inceptionYear) facts.inceptionYear = inceptionYear;
  if (r.isUnescoHeritage === true) facts.isUnescoHeritage = true;
  const site = sanitizeHttpsUrl(r.officialWebsite);
  if (site) facts.officialWebsite = site;
  return Object.keys(facts).length ? facts : undefined;
}

/** Defensive client-side re-validation of a details payload (never trust remote URLs blindly). */
export function sanitizePlaceDetails(raw: unknown): PlaceDetails | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const title = optStr(r.title, 200);
  if (!title) return null;
  const details: PlaceDetails = {
    title,
    photos: (Array.isArray(r.photos) ? r.photos : []).map(sanitizePhoto).filter((p): p is PlacePhoto => !!p).slice(0, 6),
    nearby: (Array.isArray(r.nearby) ? r.nearby : []).map(sanitizeNearby).filter((p): p is NearbyPlace => !!p).slice(0, 5),
    source: r.source === 'curated' ? 'curated' : 'wikipedia',
  };
  const subtitle = optStr(r.subtitle, 300);
  const extract = optStr(r.extract, 4000);
  const heroImageUrl = sanitizeImageUrl(r.heroImageUrl, 1280);
  const thumbnailUrl = sanitizeImageUrl(r.thumbnailUrl, 500);
  const facts = sanitizeFacts(r.facts);
  const countryCode = typeof r.countryCode === 'string' && /^[A-Z]{2}$/.test(r.countryCode) ? r.countryCode : undefined;
  const wikipediaUrl = sanitizeWikipediaUrl(r.wikipediaUrl);
  const wikiTitle = optStr(r.wikiTitle, 200);
  const wikidataId = typeof r.wikidataId === 'string' && /^Q\d+$/.test(r.wikidataId) ? r.wikidataId : undefined;
  const resolvedLat = finiteNum(r.resolvedLat);
  const resolvedLon = finiteNum(r.resolvedLon);
  if (subtitle) details.subtitle = subtitle;
  if (extract) details.extract = extract;
  if (heroImageUrl) details.heroImageUrl = heroImageUrl;
  if (thumbnailUrl) details.thumbnailUrl = thumbnailUrl;
  if (facts) details.facts = facts;
  if (countryCode) details.countryCode = countryCode;
  if (wikipediaUrl) details.wikipediaUrl = wikipediaUrl;
  if (wikiTitle) details.wikiTitle = wikiTitle;
  if (wikidataId) details.wikidataId = wikidataId;
  if (resolvedLat !== undefined && resolvedLon !== undefined) {
    details.resolvedLat = resolvedLat;
    details.resolvedLon = resolvedLon;
  }
  return details;
}

function readDetailsResponse(raw: unknown): PlaceDetailsResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!('details' in r)) return null;
  const details = r.details === null ? null : sanitizePlaceDetails(r.details);
  if (r.details !== null && !details) return null;
  const response: PlaceDetailsResponse = {
    details,
    fetchedAtIso: normalizeUtcIso(r.fetchedAtIso, 0),
  };
  if (r.partial === true) response.partial = true;
  return response;
}

/**
 * Place details (Wikipedia summary, ≤6 filtered photos, ≤5 nearby POIs, Wikidata quick facts).
 * Title mode when `title` is set; otherwise globe-click reverse discovery around `lat`/`lon` (≤10 km).
 * `/api/place-details` first, then direct CORS fallback (Wikipedia REST + MediaWiki/Wikidata `origin=*`).
 * Resolves `null` on invalid input, abort, or total upstream failure; `{ details: null }` = nothing notable here.
 */
export async function fetchPlaceDetails(
  req: PlaceDetailsRequest,
  signal?: AbortSignal,
): Promise<PlaceDetailsResponse | null> {
  const params: PlaceDetailsParams | null = normalizeDetailsParams(req);
  if (!params || signal?.aborted) return null;
  const key = canonicalDetailsQueryString(params);

  const cached = cache.get(key);
  if (cached) return cached;

  const proxyFetch = createJsonFetcher({ timeoutMs: PROXY_TIMEOUT_MS, signal });
  const proxied = readDetailsResponse(await proxyFetch(`${SAME_ORIGIN_URL}${key}`));
  if (signal?.aborted) return null;
  if (proxied) {
    cache.set(key, proxied, proxied.partial ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS);
    return proxied;
  }

  const directFetch = createJsonFetcher({
    timeoutMs: DIRECT_TIMEOUT_MS,
    signal,
    wikimediaHeaders: { 'Api-User-Agent': TERRA_USER_AGENT },
  });
  const { response, failed } = await aggregatePlaceDetails(params, directFetch, { cors: true });
  if (signal?.aborted || failed) return null;
  const parsed = readDetailsResponse(response);
  if (parsed) cache.set(key, parsed, parsed.partial ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS);
  return parsed;
}
