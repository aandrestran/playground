/**
 * Pure, dependency-free place-data core shared by:
 *  - `api/place-search.ts` / `api/place-details.ts` (server, compliant `User-Agent`), and
 *  - `src/services/placeSearchService.ts` / `placeDetailsService.ts` (browser direct CORS fallback, `origin=*`).
 *
 * Upstreams (all key-free): Open-Meteo Geocoding, MediaWiki Action API (generator=search / geosearch),
 * Wikipedia REST (page/summary, page/media-list), Wikidata wbgetentities.
 *
 * NOTE: must not import `@vercel/functions`, Node built-ins, or `@/` aliases (it is bundled into both runtimes).
 */
import type {
  GeoLocation,
  LocationCategory,
  NearbyPlace,
  PlaceDetails,
  PlaceDetailsResponse,
  PlacePhoto,
  PlaceQuickFacts,
  PlaceSearchResponse,
} from '../../src/types/terra';

export const TERRA_USER_AGENT = 'TERRA-Earth/1.0 (https://github.com/aandrestran/playground; place explorer)';

export const OPEN_METEO_GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
export const MEDIAWIKI_API_URL = 'https://en.wikipedia.org/w/api.php';
export const WIKIPEDIA_REST_URL = 'https://en.wikipedia.org/api/rest_v1';
export const WIKIDATA_API_URL = 'https://www.wikidata.org/w/api.php';

/** Wikimedia standard thumbnail steps (2026 compliance: never request other widths). */
export const WIKIMEDIA_STANDARD_WIDTHS = [20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840] as const;
export const IMAGE_HOST_ALLOWLIST = ['thumb.wikimedia.org', 'upload.wikimedia.org', 'flagcdn.com'] as const;

export const SEARCH_QUERY_MIN = 2;
export const SEARCH_QUERY_MAX = 80;
export const SEARCH_RESULT_LIMIT = 10;
export const MERGE_RADIUS_KM = 25;
export const NEARBY_RADIUS_M = 10_000;
export const MAX_PHOTOS = 6;
export const MAX_NEARBY = 5;
export const TITLE_MAX = 160;

/**
 * Fetches JSON and never throws: resolves the parsed body for 2xx **and 404** responses (so a missing
 * Wikipedia page is a normal empty result), and `null` on network errors, timeouts, other HTTP statuses,
 * or unparseable bodies (an upstream failure).
 */
export type JsonFetcher = (url: string) => Promise<unknown | null>;

/**
 * Shared fetcher factory. `headers` go to every upstream; `wikimediaHeaders` (e.g. the browser's
 * `Api-User-Agent`) only to Wikimedia hosts so browser CORS calls to Open-Meteo stay preflight-free.
 */
export function createJsonFetcher(options: {
  timeoutMs: number;
  headers?: Record<string, string>;
  wikimediaHeaders?: Record<string, string>;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): JsonFetcher {
  return async (url: string) => {
    if (options.signal?.aborted) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const isWikimedia = /^https:\/\/[^/]*\.(wikipedia|wikidata|wikimedia)\.org\//.test(url);
      const res = await (options.fetchImpl ?? fetch)(url, {
        signal: controller.signal,
        headers: {
          ...(options.headers ?? {}),
          ...(isWikimedia ? (options.wikimediaHeaders ?? {}) : {}),
        },
      });
      if (!res.ok && res.status !== 404) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const json: unknown = await res.json();
      return json && typeof json === 'object' ? json : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  };
}

export interface CoreOptions {
  /** Append `origin=*` to MediaWiki/Wikidata Action API URLs (anonymous browser CORS). */
  cors?: boolean;
}

type Json = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Small parsing helpers
// ---------------------------------------------------------------------------

function isRecord(val: unknown): val is Json {
  return !!val && typeof val === 'object' && !Array.isArray(val);
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function finite(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(val: unknown, max = 500): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

/** NFD diacritic-insensitive, case-insensitive fold ('São Paulo' → 'sao paulo'). */
export function foldPlaceText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function isValidLatLon(lat: number | null, lon: number | null): boolean {
  return lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

let regionNames: Intl.DisplayNames | null | undefined;
/** English country name for an ISO-3166-1 alpha-2 code via ICU (no bundled table needed server-side). */
export function countryNameFromCode(code: string | undefined | null): string | undefined {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return undefined;
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
    } catch {
      regionNames = null;
    }
  }
  try {
    const name = regionNames?.of(code.toUpperCase());
    return name && name.toUpperCase() !== code.toUpperCase() ? name : undefined;
  } catch {
    return undefined;
  }
}

function normalizeCountryCode(code: unknown): string | undefined {
  return typeof code === 'string' && /^[A-Za-z]{2}$/.test(code.trim()) ? code.trim().toUpperCase() : undefined;
}

/** Continent-ish region label from an IANA timezone ('Asia/Tokyo' → 'Asia'). */
export function regionFromTimezone(tz: string | undefined | null): string | undefined {
  if (!tz) return undefined;
  const prefix = tz.split('/')[0];
  switch (prefix) {
    case 'Asia':
      return 'Asia';
    case 'Europe':
      return 'Europe';
    case 'Africa':
      return 'Africa';
    case 'America':
      return 'Americas';
    case 'Australia':
      return 'Oceania';
    case 'Pacific':
      return 'Pacific';
    case 'Antarctica':
      return 'Antarctica';
    case 'Atlantic':
      return 'Atlantic';
    case 'Indian':
      return 'Indian Ocean';
    case 'Arctic':
      return 'Arctic';
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// URL sanitizers (strict https allowlists + Wikimedia standard width steps)
// ---------------------------------------------------------------------------

/** Largest Wikimedia standard step ≤ `width` (min 20). */
export function snapToStandardWidth(width: number): number {
  let best: number = WIKIMEDIA_STANDARD_WIDTHS[0];
  for (const step of WIKIMEDIA_STANDARD_WIDTHS) {
    if (step <= width) best = step;
  }
  return best;
}

/**
 * Normalizes and validates an image URL: protocol-relative `//` → `https:`, strips tracking query/hash,
 * requires `https:` on an allowlisted host, and snaps Wikimedia `/NNNpx-` thumbnails to a standard step
 * (optionally retargeting to `targetWidth`, never above the source width — or above `knownOriginalWidth`
 * when the original's size is known, e.g. from a REST summary). Returns `undefined` if unsafe.
 */
export function sanitizeImageUrl(raw: unknown, targetWidth?: number, knownOriginalWidth?: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let value = raw.trim();
  if (!value) return undefined;
  if (value.startsWith('//')) value = `https:${value}`;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:') return undefined;
  if (!(IMAGE_HOST_ALLOWLIST as readonly string[]).includes(parsed.hostname)) return undefined;
  if (parsed.username || parsed.password || parsed.port) return undefined;
  parsed.search = '';
  parsed.hash = '';

  if (parsed.hostname !== 'flagcdn.com') {
    const segments = parsed.pathname.split('/');
    const last = segments[segments.length - 1] ?? '';
    const match = /^(\d+)px-(.+)$/.exec(last);
    if (match) {
      const sourceWidth = Number(match[1]);
      // Never upscale past the source: the thumb's own width, or the original's width when the caller knows it.
      const ceiling = knownOriginalWidth !== undefined && knownOriginalWidth > 0 ? knownOriginalWidth : sourceWidth;
      const desired = targetWidth !== undefined ? Math.min(targetWidth, ceiling) : sourceWidth;
      segments[segments.length - 1] = `${snapToStandardWidth(desired)}px-${match[2]}`;
      parsed.pathname = segments.join('/');
    }
  }
  return parsed.toString();
}

/** Accepts only `https://en.wikipedia.org/...` links. */
export function sanitizeWikipediaUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const parsed = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'en.wikipedia.org') return undefined;
    if (parsed.username || parsed.password || parsed.port) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/** Accepts only absolute `https:` URLs (official websites from Wikidata P856). */
export function sanitizeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 300) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function wikiTitleToSlug(title: string): string {
  return title.trim().replace(/\s+/g, '_');
}

export function wikiTitleFromSlug(slug: string): string {
  return slug.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

export function wikipediaUrlForTitle(title: string): string {
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitleToSlug(title))}`;
}

// ---------------------------------------------------------------------------
// Query canonicalization (shared by routes and client services so the client hits canonical URLs)
// ---------------------------------------------------------------------------

/** Trim + collapse whitespace + lowercase; `null` when outside 2..80 chars. */
export function normalizeSearchQuery(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const collapsed = raw.replace(/\s+/g, ' ').trim().toLowerCase();
  if (collapsed.length < SEARCH_QUERY_MIN || collapsed.length > SEARCH_QUERY_MAX) return null;
  return collapsed;
}

export function canonicalSearchQueryString(normalized: string): string {
  return `?q=${encodeURIComponent(normalized)}`;
}

export interface PlaceDetailsParams {
  title?: string;
  lat?: number;
  lon?: number;
  qid?: string;
  cc?: string;
}

function snap001(value: number): number {
  return Math.round(value * 100) / 100 || 0;
}

/**
 * Validates and canonicalizes place-details params: title trimmed/collapsed (1..160), lat/lon snapped
 * to 0.01° (both or neither), `qid` = `Q\d+`, `cc` = ISO2 uppercase. Requires a title or a coordinate.
 */
export function normalizeDetailsParams(input: {
  title?: string | null;
  lat?: string | number | null;
  lon?: string | number | null;
  qid?: string | null;
  cc?: string | null;
}): PlaceDetailsParams | null {
  const out: PlaceDetailsParams = {};
  if (input.title !== undefined && input.title !== null) {
    const rawTitle = String(input.title);
    if (/[\x00-\x1f\x7f]/.test(rawTitle)) return null;
    const title = wikiTitleFromSlug(rawTitle);
    if (title.length < 1 || title.length > TITLE_MAX) return null;
    if (title === '.' || title === '..') return null;
    if (/[<>[\]{}|#]/.test(title)) return null;
    out.title = title;
  }
  const hasLat = input.lat !== undefined && input.lat !== null && String(input.lat).trim() !== '';
  const hasLon = input.lon !== undefined && input.lon !== null && String(input.lon).trim() !== '';
  if (hasLat !== hasLon) return null;
  if (hasLat && hasLon) {
    const lat = finite(input.lat);
    const lon = finite(input.lon);
    if (!isValidLatLon(lat, lon)) return null;
    out.lat = snap001(lat as number);
    out.lon = snap001(lon as number);
  }
  if (input.qid !== undefined && input.qid !== null && input.qid !== '') {
    const qid = String(input.qid).trim().toUpperCase();
    if (!/^Q\d{1,12}$/.test(qid)) return null;
    out.qid = qid;
  }
  if (input.cc !== undefined && input.cc !== null && input.cc !== '') {
    const cc = normalizeCountryCode(input.cc);
    if (!cc) return null;
    out.cc = cc;
  }
  if (out.title === undefined && out.lat === undefined) return null;
  return out;
}

/** Canonical `?title=&lat=&lon=&qid=&cc=` (fixed order, title as underscore slug). */
export function canonicalDetailsQueryString(params: PlaceDetailsParams): string {
  const parts: string[] = [];
  if (params.title !== undefined) parts.push(`title=${encodeURIComponent(wikiTitleToSlug(params.title))}`);
  if (params.lat !== undefined && params.lon !== undefined) {
    parts.push(`lat=${params.lat}`, `lon=${params.lon}`);
  }
  if (params.qid !== undefined) parts.push(`qid=${params.qid}`);
  if (params.cc !== undefined) parts.push(`cc=${params.cc}`);
  return `?${parts.join('&')}`;
}

// ---------------------------------------------------------------------------
// Place search (Open-Meteo Geocoding + MediaWiki generator=search)
// ---------------------------------------------------------------------------

function withCors(url: string, opts?: CoreOptions): string {
  return opts?.cors ? `${url}&origin=*` : url;
}

export function buildGeocodingUrl(query: string): string {
  return `${OPEN_METEO_GEOCODING_URL}?name=${encodeURIComponent(query)}&count=8&language=en&format=json`;
}

export function buildWikiSearchUrl(query: string, opts?: CoreOptions): string {
  return withCors(
    `${MEDIAWIKI_API_URL}?action=query&format=json&formatversion=2&generator=search` +
      `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=10&gsrnamespace=0` +
      '&prop=coordinates|pageimages|description|pageprops&piprop=thumbnail&pithumbsize=330&pilimit=max' +
      '&coprop=type|globe|dim|country&colimit=max&ppprop=disambiguation|wikibase_item',
    opts,
  );
}

const OM_FEATURE_LABEL: Record<string, string> = {
  PPLC: 'Capital city',
  PPLA: 'Regional capital',
  PPLA2: 'City',
  PPLA3: 'Town',
  PPLA4: 'Town',
  PPL: 'Populated place',
  PPLX: 'Neighbourhood',
  PCLI: 'Country',
  PCLD: 'Dependent territory',
  ADM1: 'State / province',
  ADM2: 'District',
  ISL: 'Island',
  MT: 'Mountain',
  PK: 'Peak',
  VLC: 'Volcano',
  LK: 'Lake',
  BAY: 'Bay',
  AIRP: 'Airport',
};

export function categoryFromFeatureCode(code: string | undefined): LocationCategory {
  if (!code) return 'city';
  if (code.startsWith('PCL') || code === 'TERR') return 'country';
  if (code.startsWith('ADM') || code === 'RGN' || code === 'AREA') return 'region';
  if (code.startsWith('PPL')) return 'city';
  if (['MT', 'MTS', 'PK', 'PKS', 'VLC', 'ISL', 'ISLS', 'LK', 'BAY', 'DSRT', 'GLCR', 'RF', 'CNYN', 'FLLS', 'VAL', 'PLAT'].includes(code)) {
    return 'natural';
  }
  if (code === 'AIRP' || code === 'SPCE' || code === 'MSSN') return 'landmark';
  return 'landmark';
}

export function categoryFromWikiCoordType(type: string | undefined, description?: string): LocationCategory {
  const t = (type ?? '').toLowerCase().replace(/\(.*$/, '');
  if (t === 'country') return 'country';
  if (t === 'state' || t === 'adm1st' || t === 'adm2nd' || t === 'adm3rd') return 'region';
  if (t === 'city') return 'city';
  if (['mountain', 'isle', 'waterbody', 'river', 'glacier', 'forest', 'pass'].includes(t)) return 'natural';
  const d = (description ?? '').toLowerCase();
  if (/\b(spaceport|launch site|cosmodrome|space cent(er|re))\b/.test(d)) return 'spaceport';
  if (/\b(country|sovereign state)\b/.test(d)) return 'country';
  if (/\b(city|capital|town|municipality|metropolis|village)\b/.test(d)) return 'city';
  if (/\b(mountain|volcano|peak|island|lake|river|desert|glacier|reef|canyon|waterfall|national park|archipelago|sea|ocean)\b/.test(d)) {
    return 'natural';
  }
  if (/\b(province|state|region|prefecture|county|district)\b/.test(d)) return 'region';
  return 'landmark';
}

/** Approximate fly-to distance (Earth radii from center) by place scale. */
export function cameraDistanceFor(category: LocationCategory, population?: number, dimM?: number): number {
  if (dimM !== undefined && dimM > 0) {
    const km = dimM / 1000;
    if (km >= 1000) return 2.6;
    if (km >= 300) return 2.1;
    if (km >= 60) return 1.8;
  }
  switch (category) {
    case 'country':
      return 2.4;
    case 'region':
      return 1.95;
    case 'city':
      return population !== undefined && population >= 1_000_000 ? 1.6 : 1.5;
    case 'natural':
      return 1.6;
    case 'spaceport':
      return 1.5;
    default:
      return 1.45;
  }
}

interface ScoredLocation {
  loc: GeoLocation;
  score: number;
}

/** Parses Open-Meteo geocoding payload into scored GeoLocations (filters the `-9999` elevation sentinel). */
export function parseGeocodingResults(payload: unknown, query: string): ScoredLocation[] {
  if (!isRecord(payload)) return [];
  const foldedQuery = foldPlaceText(query);
  const out: ScoredLocation[] = [];
  asArray(payload.results).forEach((raw, index) => {
    if (!isRecord(raw)) return;
    const lat = finite(raw.latitude);
    const lon = finite(raw.longitude);
    const name = str(raw.name, 120);
    if (!name || !isValidLatLon(lat, lon)) return;
    const featureCode = str(raw.feature_code, 10);
    const category = categoryFromFeatureCode(featureCode);
    const countryCode = normalizeCountryCode(raw.country_code);
    const country = str(raw.country, 80) ?? countryNameFromCode(countryCode) ?? '';
    const admin1 = str(raw.admin1, 80);
    const timezone = str(raw.timezone, 64);
    const popRaw = finite(raw.population);
    const population = popRaw !== null && popRaw > 0 ? Math.round(popRaw) : undefined;
    const elevRaw = finite(raw.elevation);
    const elevationM = elevRaw === null || elevRaw <= -9000 ? null : elevRaw;
    const label = (featureCode && OM_FEATURE_LABEL[featureCode]) ?? (category === 'city' ? 'Place' : 'Location');
    const where = [admin1 && admin1 !== name ? admin1 : undefined, country || undefined].filter(Boolean).join(', ');
    const loc: GeoLocation = {
      id: `om-${finite(raw.id) ?? `${(lat as number).toFixed(3)}_${(lon as number).toFixed(3)}`}`,
      name,
      country,
      countryCode,
      region: regionFromTimezone(timezone) ?? admin1 ?? (country || 'Earth'),
      admin1,
      category,
      lat: lat as number,
      lon: lon as number,
      elevationM,
      summary: where ? `${label} in ${where}` : label,
      cameraDistance: cameraDistanceFor(category, population),
      population,
      timezone,
      source: 'remote',
    };
    const major = (population ?? 0) >= 50_000 || featureCode === 'PPLC' || featureCode === 'PPLA' || category === 'country';
    let score = 90 - index * 6 + Math.log10((population ?? 0) + 1) * 4;
    if (foldPlaceText(name) === foldedQuery && major) score += 20;
    out.push({ loc, score });
  });
  return out;
}

/** Parses MediaWiki generator=search payload, keeping only Earth-globe, non-disambiguation pages. */
export function parseWikiSearchResults(payload: unknown, query: string): ScoredLocation[] {
  if (!isRecord(payload) || !isRecord(payload.query)) return [];
  const foldedQuery = foldPlaceText(query);
  const pages = asArray(payload.query.pages)
    .filter(isRecord)
    .sort((a, b) => (finite(a.index) ?? 99) - (finite(b.index) ?? 99));
  const out: ScoredLocation[] = [];
  pages.forEach((page, order) => {
    const title = str(page.title, 160);
    if (!title || /\(disambiguation\)$/i.test(title)) return;
    const pageprops = isRecord(page.pageprops) ? page.pageprops : {};
    if ('disambiguation' in pageprops) return;
    const coord = asArray(page.coordinates).find(isRecord);
    if (!coord) return;
    const globe = typeof coord.globe === 'string' ? coord.globe.toLowerCase() : 'earth';
    if (globe !== 'earth') return;
    const lat = finite(coord.lat);
    const lon = finite(coord.lon);
    if (!isValidLatLon(lat, lon)) return;
    const description = str(page.description, 160);
    const category = categoryFromWikiCoordType(str(coord.type, 40), description);
    const countryCode = normalizeCountryCode(coord.country);
    const country = countryNameFromCode(countryCode) ?? '';
    const dim = finite(coord.dim) ?? undefined;
    const wikidataId = typeof pageprops.wikibase_item === 'string' && /^Q\d+$/.test(pageprops.wikibase_item)
      ? pageprops.wikibase_item
      : undefined;
    const thumb = isRecord(page.thumbnail) ? sanitizeImageUrl(page.thumbnail.source, 330) : undefined;
    const loc: GeoLocation = {
      id: `wiki-${finite(page.pageid) ?? wikiTitleToSlug(title)}`,
      name: title.replace(/\s*\([^)]*\)\s*$/, '') || title,
      country,
      countryCode,
      region: country || 'Earth',
      category,
      lat: lat as number,
      lon: lon as number,
      elevationM: null,
      summary: description ?? `${title} on Wikipedia`,
      cameraDistance: cameraDistanceFor(category, undefined, dim),
      wikiTitle: title,
      wikidataId,
      thumbnailUrl: thumb,
      source: 'remote',
    };
    const folded = foldPlaceText(loc.name);
    let score = 100 - order * 8;
    if (folded === foldedQuery) score += 20;
    else if (folded.startsWith(foldedQuery) || folded.includes(foldedQuery)) score += 10;
    out.push({ loc, score });
  });
  return out;
}

function namesRelated(a: string, b: string): boolean {
  const fa = foldPlaceText(a);
  const fb = foldPlaceText(b);
  if (!fa || !fb) return false;
  return fa === fb || fa.includes(fb) || fb.includes(fa);
}

/**
 * Merges geocoding + Wikipedia hits: a Wikipedia page within 25 km of a geocoding hit with a related
 * name enriches it (thumbnail, wikiTitle, QID, description) instead of duplicating it.
 */
export function mergeSearchResults(
  geo: ScoredLocation[],
  wiki: ScoredLocation[],
  limit = SEARCH_RESULT_LIMIT,
): GeoLocation[] {
  const merged: ScoredLocation[] = geo.map((g) => ({ loc: { ...g.loc }, score: g.score }));
  const consumed = new Set<number>();
  for (const w of wiki) {
    let bestIdx = -1;
    let bestDist = Infinity;
    merged.forEach((m, idx) => {
      if (consumed.has(idx) || m.loc.wikiTitle) return;
      const d = haversineKm(m.loc.lat, m.loc.lon, w.loc.lat, w.loc.lon);
      if (d <= MERGE_RADIUS_KM && d < bestDist && namesRelated(m.loc.name, w.loc.name)) {
        bestDist = d;
        bestIdx = idx;
      }
    });
    if (bestIdx >= 0) {
      const target = merged[bestIdx];
      consumed.add(bestIdx);
      target.loc = {
        ...target.loc,
        wikiTitle: w.loc.wikiTitle,
        wikidataId: w.loc.wikidataId,
        thumbnailUrl: w.loc.thumbnailUrl,
        summary: w.loc.summary || target.loc.summary,
        countryCode: target.loc.countryCode ?? w.loc.countryCode,
      };
      target.score = Math.max(target.score, w.score) + 15;
    } else {
      merged.push({ loc: { ...w.loc }, score: w.score });
    }
  }
  // Drop near-identical duplicates (same folded name within the merge radius), keeping the higher score.
  merged.sort((a, b) => b.score - a.score);
  const result: GeoLocation[] = [];
  for (const entry of merged) {
    const dup = result.some(
      (r) =>
        foldPlaceText(r.name) === foldPlaceText(entry.loc.name) &&
        haversineKm(r.lat, r.lon, entry.loc.lat, entry.loc.lon) <= MERGE_RADIUS_KM,
    );
    if (!dup) result.push(entry.loc);
    if (result.length >= limit) break;
  }
  return result;
}

export interface SearchAggregate {
  response: PlaceSearchResponse;
  /** Both upstreams failed. */
  failed: boolean;
}

/** Runs both upstreams in parallel and merges them. `query` must already be normalized. */
export async function aggregatePlaceSearch(
  query: string,
  fetchJson: JsonFetcher,
  opts?: CoreOptions,
): Promise<SearchAggregate> {
  const [geoPayload, wikiPayload] = await Promise.all([
    fetchJson(buildGeocodingUrl(query)),
    fetchJson(buildWikiSearchUrl(query, opts)),
  ]);
  const geoOk = isRecord(geoPayload) && !('error' in geoPayload && geoPayload.error === true);
  const wikiOk = isRecord(wikiPayload) && !('error' in wikiPayload);
  const results = mergeSearchResults(
    geoOk ? parseGeocodingResults(geoPayload, query) : [],
    wikiOk ? parseWikiSearchResults(wikiPayload, query) : [],
  );
  const response: PlaceSearchResponse = { query, results, fetchedAtIso: new Date().toISOString() };
  if (geoOk !== wikiOk) response.partial = true;
  return { response, failed: !geoOk && !wikiOk };
}

// ---------------------------------------------------------------------------
// Place details (REST summary + media-list + geosearch + Wikidata)
// ---------------------------------------------------------------------------

export function buildSummaryUrl(title: string): string {
  return `${WIKIPEDIA_REST_URL}/page/summary/${encodeURIComponent(wikiTitleToSlug(title))}?redirect=true`;
}

export function buildMediaListUrl(title: string): string {
  return `${WIKIPEDIA_REST_URL}/page/media-list/${encodeURIComponent(wikiTitleToSlug(title))}?redirect=true`;
}

export function buildGeosearchUrl(lat: number, lon: number, opts?: CoreOptions, limit = 20): string {
  return withCors(
    `${MEDIAWIKI_API_URL}?action=query&format=json&formatversion=2&generator=geosearch` +
      `&ggscoord=${lat}|${lon}&ggsradius=${NEARBY_RADIUS_M}&ggslimit=${limit}&ggsglobe=earth&ggsnamespace=0` +
      '&prop=coordinates|pageimages|description|pageprops&piprop=thumbnail&pithumbsize=120&pilimit=max' +
      '&coprop=type|globe|country&colimit=max&ppprop=disambiguation|wikibase_item',
    opts,
  );
}

export function buildWikidataUrl(qid: string, opts?: CoreOptions): string {
  return withCors(
    `${WIKIDATA_API_URL}?action=wbgetentities&format=json&props=claims&ids=${encodeURIComponent(qid)}`,
    opts,
  );
}

const PHOTO_EXCLUDED_EXT = /\.(svg|gif|tiff?|pdf|djvu|webm|ogv|ogg|oga|mp3|mp4|wav|flac|mid|stl)$/i;
const PHOTO_EXCLUDED_WORDS =
  /\b(map|maps|mapa|karte|carte|locator|location|locmap|flag|flags|logo|logos|logotype|coat of arms|coa|arms|emblem|seal|insignia|icon|symbol|diagram|chart|graph|plot|signature|blank|relief|topographic|topography|orthographic|projection|wappen|escudo|blason|stemma|population|climate|floor plan|site plan|plan of|schematic|route|timeline|census|svg|caricature|cartoon|calligramme|calligram|poster|stamp|banknote|coin|screenshot|infographic)\b/i;

/** True for real photos (no SVG/GIF/maps/flags/logos/diagrams). */
export function isPhotoMediaTitle(title: string): boolean {
  const bare = title.replace(/^(File|Image):/i, '');
  if (PHOTO_EXCLUDED_EXT.test(bare)) return false;
  const words = bare.replace(/\.[a-z0-9]+$/i, '').replace(/[_\-.,()]+/g, ' ');
  return !PHOTO_EXCLUDED_WORDS.test(words);
}

function thumbWidthOf(url: string): number | null {
  const m = /\/(\d+)px-[^/]+$/.exec(new URL(url).pathname);
  return m ? Number(m[1]) : null;
}

function commonsUrlFor(fileTitle: string, sourceUrl: string): string {
  const slug = encodeURIComponent(wikiTitleToSlug(fileTitle)).replace(/^File%3A/i, 'File:');
  // Non-free/local enwiki files live on en.wikipedia, everything else on Commons.
  return sourceUrl.includes('/wikipedia/en/')
    ? `https://en.wikipedia.org/wiki/${slug}`
    : `https://commons.wikimedia.org/wiki/${slug}`;
}

/**
 * Filters a REST `media-list` payload into ≤6 photos (500px thumb, 1280px-or-smaller full).
 * Order: lead image, then JPEG photographs, then other raster formats (PNG/WebP are often drawings).
 */
export function parseMediaList(payload: unknown, max = MAX_PHOTOS): PlacePhoto[] {
  if (!isRecord(payload)) return [];
  const seen = new Set<string>();
  const lead: PlacePhoto[] = [];
  const jpeg: PlacePhoto[] = [];
  const other: PlacePhoto[] = [];
  for (const item of asArray(payload.items)) {
    if (!isRecord(item) || item.type !== 'image') continue;
    if (item.showInGallery === false) continue;
    const title = str(item.title, 240);
    if (!title || seen.has(title) || !isPhotoMediaTitle(title)) continue;
    const srcset = asArray(item.srcset).filter(isRecord);
    const sources = srcset
      .map((s) => sanitizeImageUrl(s.src))
      .filter((s): s is string => !!s && !new URL(s).hostname.endsWith('flagcdn.com'));
    if (!sources.length) continue;
    const widths = sources.map((s) => thumbWidthOf(s) ?? 4000);
    const maxWidth = Math.max(...widths);
    const minWidth = Math.min(...widths);
    if (maxWidth < 250) continue; // icons / tiny inline images
    const smallest = sources[widths.indexOf(minWidth)];
    const largest = sources[widths.indexOf(maxWidth)];
    const thumbUrl = sanitizeImageUrl(smallest, 500);
    const fullUrl = sanitizeImageUrl(largest, 1280);
    if (!thumbUrl || !fullUrl) continue;
    seen.add(title);
    const caption = isRecord(item.caption) ? str(item.caption.text, 220) : undefined;
    const photo: PlacePhoto = { thumbUrl, fullUrl, title, commonsUrl: commonsUrlFor(title, fullUrl) };
    if (caption) photo.caption = caption;
    if (item.leadImage === true) lead.push(photo);
    else if (/\.jpe?g$/i.test(title)) jpeg.push(photo);
    else other.push(photo);
  }
  return [...lead, ...jpeg, ...other].slice(0, max);
}

interface GeoPage {
  title: string;
  lat: number;
  lon: number;
  description?: string;
  thumbnailUrl?: string;
  countryCode?: string;
  wikidataId?: string;
  /** Wikipedia {{coord}} type, e.g. 'landmark', 'city', 'event'. */
  type?: string;
}

export function parseGeosearchPages(payload: unknown): GeoPage[] {
  if (!isRecord(payload) || !isRecord(payload.query)) return [];
  const out: GeoPage[] = [];
  for (const page of asArray(payload.query.pages)) {
    if (!isRecord(page)) continue;
    const title = str(page.title, 160);
    if (!title) continue;
    const pageprops = isRecord(page.pageprops) ? page.pageprops : {};
    if ('disambiguation' in pageprops) continue;
    const coord = asArray(page.coordinates).find(isRecord);
    if (!coord) continue;
    if (typeof coord.globe === 'string' && coord.globe.toLowerCase() !== 'earth') continue;
    const lat = finite(coord.lat);
    const lon = finite(coord.lon);
    if (!isValidLatLon(lat, lon)) continue;
    out.push({
      title,
      lat: lat as number,
      lon: lon as number,
      description: str(page.description, 160),
      thumbnailUrl: isRecord(page.thumbnail) ? sanitizeImageUrl(page.thumbnail.source, 120) : undefined,
      countryCode: normalizeCountryCode(coord.country),
      wikidataId:
        typeof pageprops.wikibase_item === 'string' && /^Q\d+$/.test(pageprops.wikibase_item)
          ? pageprops.wikibase_item
          : undefined,
      type: str(coord.type, 40)?.toLowerCase().replace(/\(.*$/, ''),
    });
  }
  return out;
}

const NON_PLACE_DESCRIPTION =
  /\b(attack|attacks|bombing|bombings|battle|massacre|incident|disaster|earthquake|election|riot|riots|protest|protests|fire|war|siege|raid|shooting|explosion|crash|accident|assassination|murder|event|festival|tournament|championship|treaty|olympics|summit|government|ministry|administration|politics|history of|fair|exposition|expo|exhibition|season|match|race|marathon|grand prix|cup|league|concert|ceremony|parade|pandemic|outbreak)\b/i;

/** Event / topic articles (bombings, championships, "History of …") that are not visitable places. */
function isEventLike(page: GeoPage): boolean {
  if (page.type === 'event') return true;
  if (page.description && NON_PLACE_DESCRIPTION.test(page.description)) return true;
  if (NON_PLACE_DESCRIPTION.test(page.title) && !/\b(stadium|arena|hall|centre|center|park|building|museum|memorial)\b/i.test(page.title)) {
    return true;
  }
  return /^(history|geography|economy|culture|demographics|politics|timeline) of\b/i.test(page.title);
}

/** Visitable nearby places: drops events and admin/area articles pinned to the main article's point. */
export function isNearbyCandidate(page: GeoPage, mainLat: number, mainLon: number): boolean {
  if (isEventLike(page)) return false;
  const samePoint = haversineKm(mainLat, mainLon, page.lat, page.lon) < 0.25;
  if (samePoint && /^(city|adm1st|adm2nd|adm3rd|state|country)$/.test(page.type ?? '')) return false;
  if (samePoint && /\b(area|region|metropolitan|prefecture|metropolis)\b/i.test(`${page.title} ${page.description ?? ''}`)) {
    return false;
  }
  return true;
}

export function toNearbyPlaces(
  pages: GeoPage[],
  lat: number,
  lon: number,
  excludeTitle?: string,
  max = MAX_NEARBY,
): NearbyPlace[] {
  const exclude = excludeTitle ? foldPlaceText(excludeTitle) : null;
  return pages
    .filter((p) => !exclude || foldPlaceText(p.title) !== exclude)
    .filter((p) => isNearbyCandidate(p, lat, lon))
    .map((p) => {
      const nearby: NearbyPlace = {
        title: p.title,
        lat: p.lat,
        lon: p.lon,
        distanceKm: Math.round(haversineKm(lat, lon, p.lat, p.lon) * 10) / 10,
        wikiTitle: p.title,
      };
      if (p.description) nearby.description = p.description;
      if (p.thumbnailUrl) nearby.thumbnailUrl = p.thumbnailUrl;
      if (p.countryCode) nearby.countryCode = p.countryCode;
      return nearby;
    })
    .filter((p) => p.distanceKm <= NEARBY_RADIUS_M / 1000)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, max);
}

// --- Wikidata --------------------------------------------------------------

const UNIT_TO_METRES: Record<string, number> = {
  Q11573: 1, // metre
  Q3710: 0.3048, // foot
  Q828224: 1000, // kilometre
  Q253276: 1609.344, // mile
};

const UNIT_TO_KM2: Record<string, number> = {
  Q712226: 1, // square kilometre
  Q35852: 0.01, // hectare
  Q25343: 1e-6, // square metre
  Q232291: 2.589988110336, // square mile
  Q81292: 0.0040468564224, // acre
};

const WORLD_HERITAGE_SITE_QID = 'Q9259';

function bestClaims(claims: Json, prop: string): Json[] {
  const list = asArray(claims[prop]).filter(isRecord).filter((c) => c.rank !== 'deprecated');
  const preferred = list.filter((c) => c.rank === 'preferred');
  return preferred.length ? preferred : list;
}

function claimValue(claim: Json): unknown {
  const snak = isRecord(claim.mainsnak) ? claim.mainsnak : null;
  if (!snak || snak.snaktype !== 'value' || !isRecord(snak.datavalue)) return undefined;
  return snak.datavalue.value;
}

function unitQid(unit: unknown): string | null {
  if (typeof unit !== 'string') return null;
  const m = /(Q\d+)$/.exec(unit);
  return m ? m[1] : null;
}

/** Quantity claim converted via a unit table; `unitless` multiplier applies to unit '1'. */
function quantityIn(claims: Json, prop: string, table: Record<string, number>, unitless?: number): number | undefined {
  for (const claim of bestClaims(claims, prop)) {
    const value = claimValue(claim);
    if (!isRecord(value)) continue;
    const amount = finite(value.amount);
    if (amount === null) continue;
    const unit = value.unit;
    if (unit === '1') {
      if (unitless !== undefined) return amount * unitless;
      continue;
    }
    const qid = unitQid(unit);
    if (qid && table[qid] !== undefined) return amount * table[qid];
  }
  return undefined;
}

function latestPopulation(claims: Json): number | undefined {
  const list = asArray(claims.P1082).filter(isRecord).filter((c) => c.rank !== 'deprecated');
  let best: { amount: number; time: string; preferred: boolean } | null = null;
  for (const claim of list) {
    const value = claimValue(claim);
    if (!isRecord(value)) continue;
    const amount = finite(value.amount);
    if (amount === null || amount < 0) continue;
    let time = '';
    const quals = isRecord(claim.qualifiers) ? claim.qualifiers : {};
    const pit = asArray(quals.P585).find(isRecord);
    if (pit && isRecord(pit.datavalue) && isRecord(pit.datavalue.value)) {
      time = String(pit.datavalue.value.time ?? '');
    }
    const preferred = claim.rank === 'preferred';
    if (
      !best ||
      (preferred && !best.preferred) ||
      (preferred === best.preferred && time.localeCompare(best.time) > 0)
    ) {
      best = { amount, time, preferred };
    }
  }
  return best ? Math.round(best.amount) : undefined;
}

/** Wikidata time ('+1887-01-28T00:00:00Z', '-0447-00-00T00:00:00Z') → '1887' / '447 BCE'. */
export function parseWikidataYear(time: unknown): string | undefined {
  if (typeof time !== 'string') return undefined;
  const m = /^([+-])0*(\d{1,11})-/.exec(time.trim());
  if (!m) return undefined;
  const year = Number(m[2]);
  if (!Number.isFinite(year) || year === 0) return undefined;
  return m[1] === '-' ? `${year} BCE` : String(year);
}

/** Extracts unit-normalized quick facts from a `wbgetentities` payload. */
export function parseWikidataFacts(payload: unknown, qid: string): PlaceQuickFacts | undefined {
  if (!isRecord(payload) || !isRecord(payload.entities)) return undefined;
  const entity = payload.entities[qid];
  if (!isRecord(entity) || !isRecord(entity.claims)) return undefined;
  const claims = entity.claims;
  const facts: PlaceQuickFacts = {};

  const population = latestPopulation(claims);
  if (population !== undefined && population > 0) facts.population = population;

  const elevation = quantityIn(claims, 'P2044', UNIT_TO_METRES);
  if (elevation !== undefined) facts.elevationM = Math.round(elevation);

  const area = quantityIn(claims, 'P2046', UNIT_TO_KM2);
  if (area !== undefined && area > 0) facts.areaKm2 = area >= 100 ? Math.round(area) : Math.round(area * 100) / 100;

  const height = quantityIn(claims, 'P2048', UNIT_TO_METRES);
  if (height !== undefined && height > 0) facts.heightM = Math.round(height * 10) / 10;

  for (const claim of bestClaims(claims, 'P571')) {
    const value = claimValue(claim);
    const year = isRecord(value) ? parseWikidataYear(value.time) : undefined;
    if (year) {
      facts.inceptionYear = year;
      break;
    }
  }

  const heritage = asArray(claims.P1435)
    .filter(isRecord)
    .some((c) => {
      const v = claimValue(c);
      return isRecord(v) && v.id === WORLD_HERITAGE_SITE_QID;
    });
  if (heritage || asArray(claims.P757).length > 0) facts.isUnescoHeritage = true;

  for (const claim of bestClaims(claims, 'P856')) {
    const site = sanitizeHttpsUrl(claimValue(claim));
    if (site) {
      facts.officialWebsite = site;
      break;
    }
  }

  return Object.keys(facts).length ? facts : undefined;
}

// --- Summary ---------------------------------------------------------------

interface SummaryInfo {
  title: string;
  description?: string;
  extract?: string;
  thumbnailUrl?: string;
  heroFromSummary?: string;
  wikipediaUrl?: string;
  wikidataId?: string;
  lat?: number;
  lon?: number;
}

/** Parses a REST summary; `null` for missing pages, disambiguations, and non-standard types. */
export function parseSummary(payload: unknown): SummaryInfo | null {
  if (!isRecord(payload)) return null;
  if (payload.type === 'disambiguation' || payload.type === 'no-extract' && !payload.extract) return null;
  if (payload.type !== undefined && payload.type !== 'standard' && payload.type !== 'no-extract') return null;
  const title = str(payload.title, 200);
  if (!title) return null;
  const coords = isRecord(payload.coordinates) ? payload.coordinates : null;
  const lat = coords ? finite(coords.lat) : null;
  const lon = coords ? finite(coords.lon) : null;
  const urls = isRecord(payload.content_urls) && isRecord(payload.content_urls.desktop) ? payload.content_urls.desktop : {};
  const thumbRaw = isRecord(payload.thumbnail) ? payload.thumbnail.source : undefined;
  const original = isRecord(payload.originalimage) ? payload.originalimage : null;
  const isSvg = typeof (original?.source ?? thumbRaw) === 'string' && /\.svg(\.png)?(\?|$)/i.test(String(original?.source ?? thumbRaw));
  const info: SummaryInfo = {
    title,
    description: str(payload.description, 200),
    extract: str(payload.extract, 2000),
    wikipediaUrl: sanitizeWikipediaUrl(urls.page) ?? wikipediaUrlForTitle(title),
    wikidataId:
      typeof payload.wikibase_item === 'string' && /^Q\d+$/.test(payload.wikibase_item) ? payload.wikibase_item : undefined,
  };
  if (isValidLatLon(lat, lon)) {
    info.lat = lat as number;
    info.lon = lon as number;
  }
  if (!isSvg && thumbRaw) {
    info.thumbnailUrl = sanitizeImageUrl(thumbRaw, 330);
    const originalWidth = original ? finite(original.width) : null;
    const target = originalWidth !== null ? Math.min(1280, originalWidth) : 330;
    // Re-target the 330px thumb to the largest standard step the original supports (≤1280).
    info.heroFromSummary =
      originalWidth !== null && originalWidth < 330 && original
        ? sanitizeImageUrl(original.source)
        : sanitizeImageUrl(thumbRaw, snapToStandardWidth(target), originalWidth ?? undefined);
  }
  return info;
}

export interface DetailsAggregate {
  response: PlaceDetailsResponse;
  mode: 'title' | 'reverse';
  /** Primary upstream unreachable (vs. a legitimate empty result). */
  failed: boolean;
}

async function detailsForTitle(
  title: string,
  params: PlaceDetailsParams,
  fetchJson: JsonFetcher,
  opts: CoreOptions | undefined,
  prefetchedGeo: GeoPage[] | null,
): Promise<{ details: PlaceDetails | null; partial: boolean; failed: boolean }> {
  const summaryPayload = await fetchJson(buildSummaryUrl(title));
  if (summaryPayload === null) return { details: null, partial: false, failed: true };
  const summary = parseSummary(summaryPayload);
  if (!summary) return { details: null, partial: false, failed: false };

  const lat = summary.lat ?? params.lat;
  const lon = summary.lon ?? params.lon;
  const qid = params.qid ?? summary.wikidataId;

  const [mediaPayload, geoPayload, wikidataPayload] = await Promise.all([
    fetchJson(buildMediaListUrl(summary.title)),
    prefetchedGeo || lat === undefined || lon === undefined
      ? Promise.resolve(undefined)
      : fetchJson(buildGeosearchUrl(Math.round(lat * 1e4) / 1e4, Math.round(lon * 1e4) / 1e4, opts)),
    qid ? fetchJson(buildWikidataUrl(qid, opts)) : Promise.resolve(undefined),
  ]);

  let partial = false;
  if (mediaPayload === null || geoPayload === null || wikidataPayload === null) partial = true;

  const photos = parseMediaList(mediaPayload);
  const geoPages = prefetchedGeo ?? (geoPayload ? parseGeosearchPages(geoPayload) : []);
  const nearby = lat !== undefined && lon !== undefined ? toNearbyPlaces(geoPages, lat, lon, summary.title) : [];
  const facts = qid && wikidataPayload ? parseWikidataFacts(wikidataPayload, qid) : undefined;

  const self = geoPages.find((p) => foldPlaceText(p.title) === foldPlaceText(summary.title));
  const countryCode =
    params.cc ??
    self?.countryCode ??
    (lat !== undefined && lon !== undefined
      ? geoPages
          .filter((p) => p.countryCode)
          .sort((a, b) => haversineKm(lat, lon, a.lat, a.lon) - haversineKm(lat, lon, b.lat, b.lon))[0]?.countryCode
      : undefined);

  const details: PlaceDetails = {
    title: summary.title,
    photos,
    nearby,
    source: 'wikipedia',
    wikiTitle: summary.title,
  };
  if (summary.description) details.subtitle = summary.description;
  if (summary.extract) details.extract = summary.extract;
  const hero = photos[0]?.fullUrl ?? summary.heroFromSummary;
  if (hero) details.heroImageUrl = hero;
  const thumb = summary.thumbnailUrl ?? photos[0]?.thumbUrl;
  if (thumb) details.thumbnailUrl = thumb;
  if (facts) details.facts = facts;
  if (countryCode) details.countryCode = countryCode;
  if (summary.wikipediaUrl) details.wikipediaUrl = summary.wikipediaUrl;
  if (qid) details.wikidataId = qid;
  if (lat !== undefined && lon !== undefined) {
    details.resolvedLat = lat;
    details.resolvedLon = lon;
  }
  return { details, partial, failed: false };
}

/**
 * Title mode (`title` given): summary → (media-list ∥ geosearch ∥ Wikidata).
 * Reverse mode (only lat/lon): geosearch ≤10 km → nearest article → title mode (reusing geosearch for nearby).
 * `details: null` is a legitimate empty answer (open ocean, disambiguation, missing page).
 */
export async function aggregatePlaceDetails(
  params: PlaceDetailsParams,
  fetchJson: JsonFetcher,
  opts?: CoreOptions,
): Promise<DetailsAggregate> {
  const fetchedAtIso = () => new Date().toISOString();

  if (params.title !== undefined) {
    const result = await detailsForTitle(params.title, params, fetchJson, opts, null);
    // Missing/disambiguation title with a coordinate hint → reverse discovery instead of nothing.
    if (!result.details && !result.failed && params.lat !== undefined && params.lon !== undefined) {
      const reverse = await aggregatePlaceDetails({ lat: params.lat, lon: params.lon, cc: params.cc }, fetchJson, opts);
      return { ...reverse, mode: 'title' };
    }
    const response: PlaceDetailsResponse = { details: result.details, fetchedAtIso: fetchedAtIso() };
    if (result.partial) response.partial = true;
    return { response, mode: 'title', failed: result.failed };
  }

  const lat = params.lat as number;
  const lon = params.lon as number;
  const geoPayload = await fetchJson(buildGeosearchUrl(lat, lon, opts));
  // MediaWiki reports some failures (including throttling) in an HTTP 200 response.
  if (!isRecord(geoPayload) || 'error' in geoPayload || 'errors' in geoPayload) {
    return { response: { details: null, fetchedAtIso: fetchedAtIso() }, mode: 'reverse', failed: true };
  }
  const pages = parseGeosearchPages(geoPayload).sort(
    (a, b) => haversineKm(lat, lon, a.lat, a.lon) - haversineKm(lat, lon, b.lat, b.lon),
  );
  const nearest = pages.find((p) => !isEventLike(p));
  if (!nearest || haversineKm(lat, lon, nearest.lat, nearest.lon) > NEARBY_RADIUS_M / 1000) {
    return { response: { details: null, fetchedAtIso: fetchedAtIso() }, mode: 'reverse', failed: false };
  }
  const result = await detailsForTitle(
    nearest.title,
    { ...params, qid: params.qid ?? nearest.wikidataId },
    fetchJson,
    opts,
    pages,
  );
  if (result.details && result.details.resolvedLat === undefined) {
    result.details.resolvedLat = nearest.lat;
    result.details.resolvedLon = nearest.lon;
  }
  const response: PlaceDetailsResponse = { details: result.details, fetchedAtIso: fetchedAtIso() };
  if (result.partial) response.partial = true;
  // Nearest article found but its summary was unreachable → upstream failure (502), not "nothing here".
  return { response, mode: 'reverse', failed: result.failed && !result.details };
}
