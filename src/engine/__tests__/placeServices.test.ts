import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalDetailsQueryString,
  haversineKm,
  isPhotoMediaTitle,
  normalizeDetailsParams,
  normalizeSearchQuery,
  parseMediaList,
  parseWikidataFacts,
  parseWikidataYear,
  sanitizeImageUrl,
  sanitizeWikipediaUrl,
  snapToStandardWidth,
  WIKIMEDIA_STANDARD_WIDTHS,
} from '../../../api/_lib/placeCore';
import { GET as getPlaceDetails } from '../../../api/place-details';
import { sanitizeHttpsUrl } from '../../../api/_lib/http';
import { normalizeUtcIso } from '../../../api/_lib/json';
import { parseDailyForecast } from '../../../api/_lib/weatherCore';
import { LruCache } from '@/services/lruCache';
import {
  clearPlaceDetailsCache,
  fetchPlaceDetails,
  placeDetailsQueryString,
  placeDetailsRequestFor,
  sanitizePlaceDetails,
} from '@/services/placeDetailsService';
import {
  clearPlaceSearchCache,
  sanitizeRemoteLocation,
  searchPlaces,
} from '@/services/placeSearchService';
import { canonicalWeatherQuery, fetchSurfaceWeather } from '@/services/weatherService';
import type { GeoLocation } from '@/types/terra';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function urlOf(input: unknown): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
}

describe('image / link sanitizers', () => {
  it('normalizes protocol-relative URLs, strips tracking, enforces https + host allowlist', () => {
    expect(sanitizeImageUrl('//upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg?utm_source=a#frag')).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg',
    );
    expect(sanitizeImageUrl('https://flagcdn.com/jp.svg')).toBe('https://flagcdn.com/jp.svg');
    expect(sanitizeImageUrl('http://upload.wikimedia.org/x.jpg')).toBeUndefined();
    expect(sanitizeImageUrl('https://evil.example.com/x.jpg')).toBeUndefined();
    expect(sanitizeImageUrl('https://upload.wikimedia.org.evil.com/x.jpg')).toBeUndefined();
    expect(sanitizeImageUrl('https://user:pw@upload.wikimedia.org/x.jpg')).toBeUndefined();
    expect(sanitizeImageUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeImageUrl('data:image/png;base64,AAAA')).toBeUndefined();
    expect(sanitizeImageUrl(42)).toBeUndefined();
    expect(sanitizeImageUrl('')).toBeUndefined();
  });

  it('snaps Wikimedia thumbnails to standard width steps and never upscales past the source', () => {
    const base = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/';
    expect(sanitizeImageUrl(`${base}640px-X.jpg`)).toBe(`${base}500px-X.jpg`);
    expect(sanitizeImageUrl(`${base}1280px-X.jpg`, 500)).toBe(`${base}500px-X.jpg`);
    expect(sanitizeImageUrl(`${base}330px-X.jpg`, 1280)).toBe(`${base}330px-X.jpg`);
    expect(sanitizeImageUrl(`${base}330px-X.jpg`, 1280, 2000)).toBe(`${base}1280px-X.jpg`);
    expect(sanitizeImageUrl(`${base}330px-X.jpg`, 1280, 700)).toBe(`${base}500px-X.jpg`);
    expect(sanitizeImageUrl(`${base}7px-X.jpg`)).toBe(`${base}20px-X.jpg`);
    for (const w of [1, 59, 333, 999, 1300, 5000]) {
      expect(WIKIMEDIA_STANDARD_WIDTHS as readonly number[]).toContain(snapToStandardWidth(w));
    }
  });

  it('accepts only en.wikipedia links and https official websites', () => {
    expect(sanitizeWikipediaUrl('https://en.wikipedia.org/wiki/Tokyo')).toBe('https://en.wikipedia.org/wiki/Tokyo');
    expect(sanitizeWikipediaUrl('https://fr.wikipedia.org/wiki/Tokyo')).toBeUndefined();
    expect(sanitizeWikipediaUrl('http://en.wikipedia.org/wiki/Tokyo')).toBeUndefined();
    expect(sanitizeHttpsUrl('https://www.toureiffel.paris')).toBe('https://www.toureiffel.paris/');
    expect(sanitizeHttpsUrl('http://insecure.example.com')).toBeUndefined();
    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeHttpsUrl('https://localhost')).toBeUndefined();
  });
});

describe('media-list photo filter', () => {
  it('rejects SVG/GIF/maps/flags/logos/diagrams and keeps real photos', () => {
    expect(isPhotoMediaTitle('File:Tokyo_Tower_2023.jpg')).toBe(true);
    expect(isPhotoMediaTitle('File:Mapple_orchard.jpg')).toBe(true);
    for (const bad of [
      'File:Flag_of_Japan.svg',
      'File:Tokyo_location_map.png',
      'File:Animated.gif',
      'File:Eiffel_Tower_logo.png',
      'File:Coat_of_arms_of_Paris.png',
      'File:Japan_relief_map.jpg',
      'File:Population_chart.png',
      'File:Caricature_Gustave_Eiffel.png',
      'File:Report.pdf',
    ]) {
      expect(isPhotoMediaTitle(bad)).toBe(false);
    }
  });

  it('caps at 6, dedupes, requires ≥250px sources and prefers lead then JPEG photos', () => {
    const item = (title: string, w = 500, extra: Record<string, unknown> = {}) => ({
      title,
      type: 'image',
      srcset: [{ src: `//thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/${title.slice(5)}/${w}px-${title.slice(5)}`, scale: '1x' }],
      ...extra,
    });
    const photos = parseMediaList({
      items: [
        item('File:Drawing.png'),
        item('File:A.jpg'),
        item('File:A.jpg'),
        item('File:Tiny.jpg', 120),
        item('File:Hidden.jpg', 500, { showInGallery: false }),
        item('File:B.jpg'),
        item('File:C.jpeg'),
        item('File:D.jpg'),
        item('File:E.jpg'),
        item('File:Lead.jpg', 500, { leadImage: true }),
        item('File:F.jpg'),
        { title: 'File:Clip.webm', type: 'video' },
        'garbage',
      ],
    });
    expect(photos).toHaveLength(6);
    expect(photos.map((p) => p.title)).toEqual(['File:Lead.jpg', 'File:A.jpg', 'File:B.jpg', 'File:C.jpeg', 'File:D.jpg', 'File:E.jpg']);
    expect(parseMediaList(null)).toEqual([]);
    expect(parseMediaList({ items: 'nope' })).toEqual([]);
  });

  it('never cuts an astral character in half when capping server-side text', () => {
    const photo = (caption: string) =>
      parseMediaList({
        items: [
          {
            title: 'File:Earth.jpg',
            type: 'image',
            srcset: [{ src: '//thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Earth.jpg/500px-Earth.jpg', scale: '1x' }],
            caption: { text: caption },
          },
        ],
      })[0];

    const tight = photo(`${'a'.repeat(218)}\u{1F30D}tail`);
    expect(tight?.caption).toBe(`${'a'.repeat(218)}…`);
    expect(() => encodeURIComponent(tight?.caption ?? '')).not.toThrow();

    const spaced = photo(`${'a'.repeat(217)} \u{1F30D}tail`);
    expect(spaced?.caption).toBe(`${'a'.repeat(217)}…`);
    expect(() => encodeURIComponent(spaced?.caption ?? '')).not.toThrow();
  });
});

describe('Wikidata facts parsing', () => {
  const claim = (value: unknown, rank = 'normal', qualifiers?: unknown) => ({
    rank,
    mainsnak: { snaktype: 'value', datavalue: { value } },
    ...(qualifiers ? { qualifiers } : {}),
  });
  const qty = (amount: string, unit: string) => ({ amount, unit: `http://www.wikidata.org/entity/${unit}` });

  it('normalizes units (ft→m, ha/m²/sq mi→km²), picks the latest population and parses years incl. BCE', () => {
    const facts = parseWikidataFacts(
      {
        entities: {
          Q1: {
            claims: {
              P1082: [
                claim({ amount: '+100' }, 'normal', { P585: [{ datavalue: { value: { time: '+2000-00-00T00:00:00Z' } } }] }),
                claim({ amount: '+250' }, 'normal', { P585: [{ datavalue: { value: { time: '+2020-00-00T00:00:00Z' } } }] }),
                claim({ amount: '+999' }, 'deprecated'),
              ],
              P2044: [claim(qty('+29032', 'Q3710'))],
              P2046: [claim(qty('+10', 'Q232291'))],
              P571: [claim({ time: '-0447-00-00T00:00:00Z' })],
              P757: [claim('1234')],
              P856: [claim('http://insecure.example.com'), claim('https://secure.example.com/')],
            },
          },
        },
      },
      'Q1',
    );
    expect(facts).toEqual({
      population: 250,
      elevationM: 8849,
      areaKm2: 25.9,
      inceptionYear: '447 BCE',
      isUnescoHeritage: true,
      // Insecure http:// website skipped in favour of the next https:// claim
      officialWebsite: 'https://secure.example.com/',
    });

    expect(parseWikidataFacts({ entities: { Q2: { claims: { P2046: [claim(qty('+5', 'Q999999'))] } } } }, 'Q2')).toBeUndefined();
    expect(parseWikidataFacts({}, 'Q1')).toBeUndefined();
    expect(parseWikidataYear('+1887-01-28T00:00:00Z')).toBe('1887');
    expect(parseWikidataYear('+0000-00-00T00:00:00Z')).toBeUndefined();
    expect(parseWikidataYear(42)).toBeUndefined();
  });
});

describe('query canonicalization', () => {
  it('normalizes search queries and details params to the exact canonical route URLs', () => {
    expect(normalizeSearchQuery('  São   PAULO ')).toBe('são paulo');
    expect(normalizeSearchQuery('a')).toBeNull();
    expect(normalizeSearchQuery('x'.repeat(81))).toBeNull();
    expect(normalizeSearchQuery(null)).toBeNull();

    const params = normalizeDetailsParams({ title: 'Eiffel Tower', lat: '48.858', lon: 2.2945, qid: 'q243', cc: 'fr' });
    expect(params).toEqual({ title: 'Eiffel Tower', lat: 48.86, lon: 2.29, qid: 'Q243', cc: 'FR' });
    expect(canonicalDetailsQueryString(params!)).toBe('?title=Eiffel_Tower&lat=48.86&lon=2.29&qid=Q243&cc=FR');
    expect(normalizeDetailsParams({ lat: -0.001, lon: 0.004 })).toEqual({ lat: 0, lon: 0 });
    expect(normalizeDetailsParams({ lat: 10 })).toBeNull();
    expect(normalizeDetailsParams({ title: '<script>' })).toBeNull();
    expect(normalizeDetailsParams({ title: 'x'.repeat(161) })).toBeNull();
    expect(normalizeDetailsParams({})).toBeNull();
    expect(normalizeDetailsParams({ title: 'Tokyo', cc: 'JPN' })).toBeNull();
    // Dot-segment path traversal titles and ASCII control chars must be rejected
    expect(normalizeDetailsParams({ title: '.' })).toBeNull();
    expect(normalizeDetailsParams({ title: '..' })).toBeNull();
    expect(normalizeDetailsParams({ title: ' . ' })).toBeNull();
    expect(normalizeDetailsParams({ title: '_.._' })).toBeNull();
    expect(normalizeDetailsParams({ title: 'Tokyo\x00' })).toBeNull();
    expect(normalizeDetailsParams({ title: 'Tokyo\nInjected' })).toBeNull();
    expect(normalizeDetailsParams({ title: 'Tokyo\r\n' })).toBeNull();
    expect(normalizeDetailsParams({ title: 'Tokyo\x1f' })).toBeNull();
    expect(normalizeDetailsParams({ title: 'Tokyo\x7f' })).toBeNull();

    const loc = { id: 'tokyo', name: 'Tokyo', lat: 35.6762, lon: 139.6503, wikiTitle: 'Tokyo', countryCode: 'JP' } as GeoLocation;
    expect(placeDetailsQueryString(placeDetailsRequestFor(loc))).toBe('?title=Tokyo&lat=35.68&lon=139.65&cc=JP');
    expect(canonicalWeatherQuery(35, -0.04)).toBe('?lat=35&lon=0');
    expect(canonicalWeatherQuery(35.6762, 139.6503)).toBe('?lat=35.7&lon=139.7');
  });

  it('rejects dot-segment and control-character titles with 400 no-store at /api/place-details', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    for (const q of ['title=.', 'title=..', 'title=Tokyo%00', 'title=Tokyo%0Afoo', 'title=Tokyo%7F']) {
      const res = await getPlaceDetails(new Request(`https://terra.local/api/place-details?${q}`));
      expect(res.status, q).toBe(400);
      expect(res.headers.get('cache-control'), q).toBe('no-store');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clamps haversineKm safely on antipodal floating-point boundary pairs', () => {
    expect(haversineKm(0, 0, 0, 0)).toBe(0);
    const antipodalPairs: Array<[number, number, number, number]> = [
      [0, 0, 0, 180],
      [90, 0, -90, 0],
      [35.6762, 139.6503, -35.6762, -40.3497],
      [48.856613, 2.352222, -48.856613, -177.647778],
      [12.345678901234, -45.678901234567, -12.345678901234, 134.321098765433],
    ];
    for (const [lat1, lon1, lat2, lon2] of antipodalPairs) {
      const d = haversineKm(lat1, lon1, lat2, lon2);
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeCloseTo(Math.PI * 6371.0088, 3);
    }
  });

  it('parses Open-Meteo times and daily arrays defensively', () => {
    expect(normalizeUtcIso('2026-12-14T09:45', 32400)).toBe('2026-12-14T00:45:00.000Z');
    expect(normalizeUtcIso('2026-12-14T09:45Z', 32400)).toBe('2026-12-14T09:45:00.000Z');
    expect(normalizeUtcIso('2026-12-14T00:00', -18000)).toBe('2026-12-14T05:00:00.000Z');
    // A local time without its UTC offset, or no time at all, is unknown rather than now.
    expect(normalizeUtcIso('2026-12-14T09:45', null)).toBeNull();
    expect(normalizeUtcIso('2026-12-14T09:45Z', null)).toBe('2026-12-14T09:45:00.000Z');
    expect(normalizeUtcIso('soon', 0)).toBeNull();
    expect(normalizeUtcIso(undefined, 0)).toBeNull();
    expect(parseDailyForecast(null)).toEqual([]);
    expect(parseDailyForecast({ time: ['bad-date'], weather_code: [1], temperature_2m_max: [1], temperature_2m_min: [0] })).toEqual([]);
  });
});

describe('LruCache', () => {
  it('evicts least-recently-used entries and expires by TTL', () => {
    let now = 0;
    const cache = new LruCache<number>(2, () => now);
    cache.set('a', 1, 100);
    cache.set('b', 2, 100);
    expect(cache.get('a')).toBe(1); // refresh a
    cache.set('c', 3, 100); // evicts b
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    now = 150;
    expect(cache.get('a')).toBeUndefined();
    cache.set('z', 9, 0);
    expect(cache.get('z')).toBeUndefined();
  });
});

describe('placeSearchService', () => {
  beforeEach(() => clearPlaceSearchCache());
  afterEach(() => vi.restoreAllMocks());

  const apiBody = {
    query: 'tokyo',
    fetchedAtIso: '2026-12-14T00:00:00.000Z',
    results: [
      { id: 'om-1', name: 'Tokyo', country: 'Japan', countryCode: 'JP', region: 'Asia', category: 'city', lat: 35.69, lon: 139.69, elevationM: 44, summary: 'Capital', thumbnailUrl: 'https://evil.example.com/x.jpg' },
      { id: 'bad', name: 'Broken', category: 'city', lat: 200, lon: 0 },
    ],
  };

  it('constructs sanitized remote locations from allowlisted fields only (no blind spread)', () => {
    const clean = sanitizeRemoteLocation({
      id: 'om-99',
      name: '  Kyoto  ',
      country: 'Japan',
      countryCode: 'jp',
      region: 'Asia',
      admin1: 'Kyoto',
      category: 'city',
      lat: 35.0116,
      lon: 135.7681,
      elevationM: 50,
      summary: 'Historic capital',
      cameraDistance: Number.NaN,
      wikiTitle: 'Kyoto',
      wikidataId: 'Q34600',
      thumbnailUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/K.jpg/500px-K.jpg?utm=1',
      population: 1465000.4,
      timezone: 'Asia/Tokyo',
      highlights: 'not-an-array',
      aliases: ['Kyo', 123, '', null, 'Heian-kyo'],
      source: 'curated',
      injectedExtra: '<script>alert(1)</script>',
    });
    expect(clean).toEqual({
      id: 'om-99',
      name: 'Kyoto',
      country: 'Japan',
      countryCode: 'JP',
      region: 'Asia',
      admin1: 'Kyoto',
      category: 'city',
      lat: 35.0116,
      lon: 135.7681,
      elevationM: 50,
      summary: 'Historic capital',
      wikiTitle: 'Kyoto',
      wikidataId: 'Q34600',
      thumbnailUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/K.jpg/330px-K.jpg',
      population: 1465000,
      timezone: 'Asia/Tokyo',
      aliases: ['Kyo', 'Heian-kyo'],
      source: 'remote',
    });
    expect('cameraDistance' in clean!).toBe(false);
    expect('highlights' in clean!).toBe(false);
    expect('injectedExtra' in (clean as unknown as Record<string, unknown>)).toBe(false);

    // Valid finite positive cameraDistance & string[] highlights are preserved; non-positive / invalid dropped
    const withDist = sanitizeRemoteLocation({
      id: 'om-100',
      name: 'Everest',
      category: 'natural',
      lat: 27.9881,
      lon: 86.925,
      cameraDistance: 1.6,
      highlights: ['8,849 m', 42, '   ', 'Himalayas'],
      population: -10,
      wikidataId: 'bogus',
      countryCode: 'NPL',
    });
    expect(withDist).toMatchObject({
      cameraDistance: 1.6,
      highlights: ['8,849 m', 'Himalayas'],
      elevationM: null,
      source: 'remote',
    });
    expect(withDist?.population).toBeUndefined();
    expect(withDist?.wikidataId).toBeUndefined();
    expect(withDist?.countryCode).toBeUndefined();

    // Non-positive cameraDistance, invalid category, non-finite coords, arrays/null rejected
    expect(sanitizeRemoteLocation({ id: 'x', name: 'X', category: 'city', lat: 0, lon: 0, cameraDistance: 0 })?.cameraDistance).toBeUndefined();
    expect(sanitizeRemoteLocation({ id: 'x', name: 'X', category: 'city', lat: 0, lon: 0, cameraDistance: -2 })?.cameraDistance).toBeUndefined();
    expect(sanitizeRemoteLocation({ id: 'x', name: 'X', category: 'city', lat: 0, lon: 0, cameraDistance: Infinity })?.cameraDistance).toBeUndefined();
    expect(sanitizeRemoteLocation({ id: 'x', name: 'X', category: 'invalid', lat: 0, lon: 0 })).toBeNull();
    expect(sanitizeRemoteLocation({ id: ' ', name: 'X', category: 'city', lat: 0, lon: 0 })).toBeNull();
    expect(sanitizeRemoteLocation({ id: 'x', name: 'X', category: 'city', lat: NaN, lon: 0 })).toBeNull();
    expect(sanitizeRemoteLocation(['not', 'an', 'object'])).toBeNull();
  });

  it('uses canonical /api/place-search, sanitizes rows, and serves repeats from the LRU cache', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(apiBody));
    const res = await searchPlaces('  TOKYO ');
    expect(urlOf(fetchMock.mock.calls[0][0])).toBe('/api/place-search?q=tokyo');
    expect(res?.results).toHaveLength(1);
    expect(res?.results[0].thumbnailUrl).toBeUndefined();
    expect(res?.results[0].source).toBe('remote');
    await searchPlaces('tokyo');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await searchPlaces('t')).toBeNull();
  });

  it('keeps the route\'s fetch time, and leaves it unknown when the route sends none', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(apiBody));
    expect((await searchPlaces('tokyo'))?.fetchedAtIso).toBe('2026-12-14T00:00:00.000Z');
    clearPlaceSearchCache();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ query: apiBody.query, results: apiBody.results }));
    expect((await searchPlaces('tokyo'))?.fetchedAtIso).toBeNull();
  });

  it('falls back to direct Open-Meteo + MediaWiki (origin=*, Api-User-Agent) when /api is unavailable', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = urlOf(input);
      if (url.startsWith('/api/')) return new Response('<!doctype html>', { status: 200 });
      if (url.includes('geocoding-api.open-meteo.com')) {
        expect(new Headers(init?.headers).has('Api-User-Agent')).toBe(false); // keep Open-Meteo CORS simple
        return json({ results: [{ id: 7, name: 'Lima', latitude: -12.04, longitude: -77.03, country_code: 'PE', country: 'Peru', feature_code: 'PPLC', population: 8000000, timezone: 'America/Lima' }] });
      }
      if (url.includes('en.wikipedia.org/w/api.php')) {
        expect(url).toContain('origin=*');
        expect(new Headers(init?.headers).get('Api-User-Agent')).toMatch(/TERRA/);
        return json({ query: { pages: [] } });
      }
      throw new TypeError('unexpected');
    });
    const res = await searchPlaces('lima');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(res?.results[0]).toMatchObject({ name: 'Lima', countryCode: 'PE', region: 'Americas' });
  });

  it('returns null when offline everywhere and when aborted (no fallback attempt after abort)', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    expect(await searchPlaces('paris')).toBeNull();
    vi.restoreAllMocks();

    const ctrl = new AbortController();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      ctrl.abort();
      throw new DOMException('Aborted', 'AbortError');
    });
    expect(await searchPlaces('rome', ctrl.signal)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('placeDetailsService', () => {
  beforeEach(() => clearPlaceDetailsCache());
  afterEach(() => vi.restoreAllMocks());

  it('re-validates details from /api (drops unsafe URLs) and caches by canonical query', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json({
        fetchedAtIso: '2026-12-14T00:00:00.000Z',
        details: {
          title: 'Tokyo',
          source: 'wikipedia',
          heroImageUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/S.jpg/1280px-S.jpg',
          wikipediaUrl: 'javascript:alert(1)',
          photos: [
            { thumbUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/S.jpg/500px-S.jpg', fullUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/S.jpg/1280px-S.jpg', commonsUrl: 'https://evil.example.com/' },
            { thumbUrl: 'https://evil.example.com/a.jpg', fullUrl: 'https://evil.example.com/b.jpg' },
          ],
          nearby: [{ title: 'Tokyo Tower', lat: 35.65, lon: 139.74, distanceKm: 4.2 }, { title: 'Bad', lat: 'x', lon: 0 }],
          facts: { officialWebsite: 'http://insecure.example.com', population: 14000000 },
        },
      }),
    );
    const res = await fetchPlaceDetails({ title: 'Tokyo', lat: 35.6762, lon: 139.6503, cc: 'jp' });
    expect(urlOf(fetchMock.mock.calls[0][0])).toBe('/api/place-details?title=Tokyo&lat=35.68&lon=139.65&cc=JP');
    expect(res?.details?.photos).toHaveLength(1);
    expect(res?.details?.photos[0].commonsUrl).toBeUndefined();
    expect(res?.details?.wikipediaUrl).toBeUndefined();
    expect(res?.details?.nearby).toEqual([{ title: 'Tokyo Tower', lat: 35.65, lon: 139.74, distanceKm: 4.2, wikiTitle: 'Tokyo Tower' }]);
    expect(res?.details?.facts).toEqual({ population: 14000000 });
    await fetchPlaceDetails({ title: 'Tokyo', lat: 35.68, lon: 139.65, cc: 'JP' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await fetchPlaceDetails({})).toBeNull();
  });

  it('keeps the route\'s fetch time, and leaves it unknown when the route sends none', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ details: null, fetchedAtIso: '2026-12-14T00:00:00.000Z' }));
    expect(await fetchPlaceDetails({ lat: -30, lon: -140 })).toEqual({ details: null, fetchedAtIso: '2026-12-14T00:00:00.000Z' });
    clearPlaceDetailsCache();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ details: null }));
    expect(await fetchPlaceDetails({ lat: -30, lon: -140 })).toEqual({ details: null, fetchedAtIso: null });
  });

  it('passes through details:null (nothing notable) and falls back to direct Wikipedia when /api fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ details: null, fetchedAtIso: 'x' }));
    expect((await fetchPlaceDetails({ lat: -30, lon: -140 }))?.details).toBeNull();
    vi.restoreAllMocks();

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.startsWith('/api/')) return new Response('bad gateway', { status: 502 });
      if (url.includes('/page/summary/Machu_Picchu')) {
        return json({ type: 'standard', title: 'Machu Picchu', description: 'Inca citadel', extract: 'Machu Picchu is…', coordinates: { lat: -13.163, lon: -72.545 } });
      }
      if (url.includes('/page/media-list/')) return json({ items: [] });
      if (url.includes('generator=geosearch')) {
        expect(url).toContain('origin=*');
        return json({ query: { pages: [{ title: 'Huayna Picchu', coordinates: [{ lat: -13.157, lon: -72.546, globe: 'earth', country: 'PE' }] }] } });
      }
      throw new TypeError('unexpected');
    });
    const res = await fetchPlaceDetails({ title: 'Machu Picchu' });
    expect(fetchMock).toHaveBeenCalled();
    expect(res?.details).toMatchObject({ title: 'Machu Picchu', subtitle: 'Inca citadel', countryCode: 'PE' });
    expect(res?.details?.nearby[0].title).toBe('Huayna Picchu');
  });

  it('sanitizePlaceDetails rejects non-objects and title-less payloads', () => {
    expect(sanitizePlaceDetails(null)).toBeNull();
    expect(sanitizePlaceDetails({ photos: [] })).toBeNull();
    expect(sanitizePlaceDetails({ title: 'X' })).toMatchObject({ title: 'X', photos: [], nearby: [], source: 'wikipedia' });
  });

  it('sanitizePlaceDetails never cuts an astral character in half when capping long text', () => {
    const details = sanitizePlaceDetails({ title: 'X', wikiTitle: `${'a'.repeat(199)}\u{1F30D}tail` });
    expect(details?.wikiTitle).toBe('a'.repeat(199));
    expect(() => encodeURIComponent(details?.wikiTitle ?? '')).not.toThrow();
  });
});

describe('weatherService upgrades', () => {
  afterEach(() => vi.restoreAllMocks());

  it('requests already-canonical integer cells and hydrates timezone/daily fields from /api/weather', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json({
        temperatureC: 20,
        windSpeedKmh: 5,
        observedTimeUtc: '2026-12-14T00:45:00.000Z',
        timezone: 'Asia/Tokyo',
        utcOffsetSeconds: 32400,
        isDay: false,
        dailyHighC: 22,
        dailyLowC: 15,
        sunriseLocal: '2026-12-14T06:41',
        sunsetLocal: 'garbage',
        dailyForecast: [{ date: '2026-12-14', weatherCode: 3, tempMaxC: 22, tempMinC: 15, uvIndexMax: null, precipProbMax: 10 }, { date: 'bad' }],
      }),
    );
    const res = await fetchSurfaceWeather(35.02, 139.0);
    expect(urlOf(fetchMock.mock.calls[0][0])).toBe('/api/weather?lat=35&lon=139');
    expect(res).toMatchObject({ timezone: 'Asia/Tokyo', utcOffsetSeconds: 32400, isDay: false, dailyHighC: 22, sunriseLocal: '2026-12-14T06:41', sunsetLocal: null });
    expect(res?.dailyForecast).toEqual([
      { date: '2026-12-14', weatherCode: 3, tempMaxC: 22, tempMinC: 15, uvIndexMax: null, precipProbMax: 10 },
    ]);
  });

  it('direct Open-Meteo fallback uses timezone=auto and converts local time to UTC', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('proxy down'))
      .mockResolvedValueOnce(
        json({
          timezone: 'America/New_York',
          utc_offset_seconds: -18000,
          current: { time: '2026-12-14T07:00', temperature_2m: 2, wind_speed_10m: 10, is_day: 0 },
          daily: { time: ['2026-12-14'], weather_code: [71], temperature_2m_max: [3], temperature_2m_min: [-4], sunrise: ['2026-12-14T07:14'], sunset: ['2026-12-14T16:29'] },
        }),
      );
    const res = await fetchSurfaceWeather(40.7128, -74.006);
    expect(urlOf(fetchMock.mock.calls[1][0])).toContain('timezone=auto');
    expect(res).toMatchObject({
      observedTimeUtc: '2026-12-14T12:00:00.000Z',
      timezone: 'America/New_York',
      isDay: false,
      dailyHighC: 3,
      dailyLowC: -4,
      sunriseLocal: '2026-12-14T07:14',
      sunsetLocal: '2026-12-14T16:29',
    });
    expect(res?.dailyForecast[0].weatherCode).toBe(71);
  });
});
