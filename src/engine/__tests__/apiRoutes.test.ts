import { afterEach, describe, expect, it, vi } from 'vitest';
import { metric } from '@vercel/functions';
import { GET as getPlaceDetails } from '../../../api/place-details';
import { GET as getPlaceSearch } from '../../../api/place-search';
import { GET as getPlanetaryEvents } from '../../../api/planetary-events';
import { GET as getSpaceWeather } from '../../../api/space-weather';
import { GET as getWeather } from '../../../api/weather';
import { fetchLivePlanetaryEvents } from '@/services/planetaryEventsService';
import { fetchLiveSpaceWeather } from '@/services/spaceWeatherService';
import { fetchSurfaceWeather } from '@/services/weatherService';

vi.mock('@vercel/functions', () => ({ metric: vi.fn() }));

describe('Vercel API route handlers & client fallbacks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates lat/lon, canonicalizes non-canonical query strings with 308, and serves canonical /api/weather requests', async () => {
    const badRes = await getWeather(new Request('https://terra.local/api/weather?lat=120&lon=10'));
    expect(badRes.status).toBe(400);
    const blankRes = await getWeather(new Request('https://terra.local/api/weather?lat=&lon='));
    expect(blankRes.status).toBe(400);

    // Non-canonical coordinate precision redirects with 308 to the canonical 0.1° URL (no upstream fetch)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          current: {
            time: '2026-12-14T00:45Z',
            temperature_2m: 6.2,
            apparent_temperature: 4.1,
            relative_humidity_2m: 96,
            weather_code: 51,
            cloud_cover: 98,
            surface_pressure: 1012.1,
            wind_speed_10m: 6.5,
            wind_direction_10m: 341,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const redirectRes = await getWeather(
      new Request('https://terra.local/api/weather?lat=35.6762&lon=139.6503'),
    );
    expect(redirectRes.status).toBe(308);
    expect(redirectRes.headers.get('location')).toBe('/api/weather?lat=35.7&lon=139.7');
    expect(fetchMock).not.toHaveBeenCalled();

    // Canonical coordinate request fetches upstream and caches with s-maxage=300
    const okRes = await getWeather(
      new Request('https://terra.local/api/weather?lat=35.7&lon=139.7'),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('cache-control')).toContain('s-maxage=300');
    const body = (await okRes.json()) as Record<string, unknown>;
    expect(body.lat).toBe(35.7);
    expect(body.lon).toBe(139.7);
    expect(body.temperatureC).toBe(6.2);
    expect(body.observedTimeUtc).toBe('2026-12-14T00:45:00.000Z');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('latitude=35.7&longitude=139.7'),
      expect.anything(),
    );
  });

  it('falls back to direct Open-Meteo on error/HTML, rejects invalid coords upfront, and respects abort signals', async () => {
    const openMeteoPayload = JSON.stringify({
      current: {
        time: '2026-12-14T01:00',
        temperature_2m: 14.5,
        apparent_temperature: 13.8,
        relative_humidity_2m: 60,
        weather_code: 2,
        cloud_cover: 40,
        surface_pressure: 1015,
        wind_speed_10m: 12,
        wind_direction_10m: 225,
      },
    });

    // Case 0: Invalid or non-finite coordinates short-circuit without making any network requests
    const fetchInvalid = vi.spyOn(globalThis, 'fetch');
    expect(await fetchSurfaceWeather(Number.NaN, 10)).toBeNull();
    expect(await fetchSurfaceWeather(95, 10)).toBeNull();
    expect(fetchInvalid).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    // Case 0b: Pre-aborted signal returns null immediately without calling fetch
    const preAborted = new AbortController();
    preAborted.abort();
    const fetchPreAborted = vi.spyOn(globalThis, 'fetch');
    expect(await fetchSurfaceWeather(48.85, 2.35, preAborted.signal)).toBeNull();
    expect(fetchPreAborted).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    // Case 1: /api/weather throws network error -> falls back to direct Open-Meteo
    const fetchErr = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce(new Response(openMeteoPayload, { status: 200 }));
    const res1 = await fetchSurfaceWeather(48.85, 2.35);
    expect(fetchErr).toHaveBeenCalledTimes(2);
    expect(res1?.temperatureC).toBe(14.5);
    expect(res1?.weatherCode).toBe(2);
    expect(res1?.windDirectionDeg).toBe(225);

    vi.restoreAllMocks();

    // Case 2: /api/weather returns 200 HTML SPA fallback -> JSON parse throws -> falls back to Open-Meteo
    const fetchHtml = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('<!doctype html><html></html>', { status: 200 }))
      .mockResolvedValueOnce(new Response(openMeteoPayload, { status: 200 }));
    const res2 = await fetchSurfaceWeather(48.85, 2.35);
    expect(fetchHtml).toHaveBeenCalledTimes(2);
    expect(res2?.temperatureC).toBe(14.5);

    vi.restoreAllMocks();

    // Case 3: caller aborts during proxy call -> does not attempt direct fallback
    const abortCtrl = new AbortController();
    const fetchAbort = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => {
      abortCtrl.abort();
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    });
    const res3 = await fetchSurfaceWeather(48.85, 2.35, abortCtrl.signal);
    expect(fetchAbort).toHaveBeenCalledTimes(1);
    expect(res3).toBeNull();

    vi.restoreAllMocks();

    // Case 4: null temperature/wind from Open-Meteo must return null (not 0°C)
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            current: {
              time: '2026-12-14T01:00',
              temperature_2m: null,
              wind_speed_10m: null,
              surface_pressure: null,
            },
          }),
          { status: 200 },
        ),
      );
    const res4 = await fetchSurfaceWeather(48.85, 2.35);
    expect(res4).toBeNull();

    vi.restoreAllMocks();

    // Case 5: optional values Open-Meteo sends as null stay null; nothing is filled in
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            current: {
              time: '2026-12-14T01:00',
              temperature_2m: 9.4,
              apparent_temperature: null,
              relative_humidity_2m: null,
              weather_code: null,
              cloud_cover: null,
              surface_pressure: null,
              wind_speed_10m: 5.5,
              wind_direction_10m: null,
            },
          }),
          { status: 200 },
        ),
      );
    const res5 = await fetchSurfaceWeather(48.85, 2.35);
    expect(res5).toMatchObject({
      temperatureC: 9.4,
      apparentTempC: null,
      humidityPct: null,
      weatherCode: null,
      cloudCoverPct: null,
      pressureHpa: null,
      windSpeedKmh: 5.5,
      windDirectionDeg: null,
      // `timezone=auto` times are local, and no UTC offset came with this one.
      observedTimeUtc: null,
    });
  });

  it('aggregates USGS + split NASA EONET queries, redirects query strings, and preserves null per feed on partial failures', async () => {
    // Cache-busting query strings must redirect canonically to /api/planetary-events
    const redirectRes = await getPlanetaryEvents(
      new Request('https://terra.local/api/planetary-events?cacheBust=1'),
    );
    expect(redirectRes.status).toBe(308);
    expect(redirectRes.headers.get('location')).toBe('/api/planetary-events');

    vi.spyOn(globalThis, 'fetch')
      // 1. USGS earthquakes
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            features: [
              {
                id: 'eq1',
                properties: { mag: 5.1, place: 'Test Ridge', time: 1700000000000, tsunami: 0, url: 'https://earthquake.usgs.gov/test' },
                geometry: { type: 'Point', coordinates: [140.2, 36.1, 25.0] },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // 2. EONET primary categories (volcanoes, severeStorms, seaLakeIce)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            events: [
              {
                id: 'ev1',
                title: 'Test Cyclone',
                categories: [{ id: 'severeStorms' }],
                sources: [{ url: 'https://eonet.gsfc.nasa.gov/ev1' }],
                geometry: [{ date: '2026-12-14T00:00:00Z', type: 'Point', coordinates: [72.8, 2.3] }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // 3. EONET wildfires
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            events: [
              {
                id: 'wf1',
                title: 'Test Wildfire',
                categories: [{ id: 'wildfires' }],
                sources: [{ url: 'javascript:alert(1)' }],
                geometry: [{ date: '2026-12-14T00:10:00Z', type: 'Point', coordinates: [-119.5, 38.2] }],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const res = await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=300');
    const json = (await res.json()) as {
      earthquakes: { id: string; mag: number }[] | null;
      naturalEvents: { id: string; category: string; sourceUrl: string }[] | null;
    };
    expect(json.earthquakes).toHaveLength(1);
    expect(json.earthquakes![0].mag).toBe(5.1);
    expect(json.naturalEvents).toHaveLength(2);
    expect(json.naturalEvents![0].category).toBe('severeStorms');
    // Unsafe non-https sourceUrl must be sanitized to safe NASA EONET fallback
    expect(json.naturalEvents![1].sourceUrl).toBe('https://eonet.gsfc.nasa.gov/');

    vi.restoreAllMocks();

    // Partial failure: USGS succeeds while both EONET queries fail -> naturalEvents: null & short cache TTL
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            features: [
              {
                id: 'eq2',
                properties: { mag: 4.8, place: 'Aleutian Arc', time: 1700000000000, tsunami: 0, url: 'https://earthquake.usgs.gov/eq2' },
                geometry: { type: 'Point', coordinates: [-175.0, 52.0, 35.0] },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response('service unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response('service unavailable', { status: 503 }));

    const partialRes = await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events'));
    expect(partialRes.status).toBe(200);
    expect(partialRes.headers.get('cache-control')).toContain('s-maxage=30');
    const partialJson = (await partialRes.json()) as {
      earthquakes: unknown[] | null;
      naturalEvents: unknown[] | null;
    };
    expect(partialJson.earthquakes).toHaveLength(1);
    expect(partialJson.naturalEvents).toBeNull();

    vi.restoreAllMocks();

    // Client retries only the failed EONET feed directly (2 category queries) and keeps it null when that fails too
    const clientFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            earthquakes: partialJson.earthquakes,
            naturalEvents: null,
            fetchedAtIso: '2026-12-14T01:00:00Z',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response('eonet down', { status: 503 }))
      .mockResolvedValueOnce(new Response('eonet down', { status: 503 }));

    const clientBundle = await fetchLivePlanetaryEvents();
    expect(clientFetch).toHaveBeenCalledTimes(3);
    expect(clientBundle?.earthquakes).toHaveLength(1);
    expect(clientBundle?.naturalEvents).toBeNull();
  });

  it.each([
    ['storms, volcanoes and ice', 'category=volcanoes'],
    ['wildfires', 'category=wildfires'],
  ])('counts natural events as failed when the EONET %s query fails, on the route and the fallback', async (_, failing) => {
    const quake = {
      id: 'eq3',
      properties: { mag: 4.2, place: 'Test Trench', time: 1700000000000 },
      geometry: { type: 'Point', coordinates: [142.0, 38.0, 30.0] },
    };
    const event = (id: string, category: string) => ({
      id,
      title: id,
      categories: [{ id: category }],
      geometry: [{ date: '2026-12-14T00:00:00Z', type: 'Point', coordinates: [10, 20] }],
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes(failing)) return new Response('eonet down', { status: 503 });
      if (url.startsWith('/api/planetary-events')) return new Response('route down', { status: 502 });
      if (url.includes('earthquake.usgs.gov')) return Response.json({ features: [quake] });
      if (url.includes('category=wildfires')) return Response.json({ events: [event('wf2', 'wildfires')] });
      if (url.includes('category=volcanoes')) return Response.json({ events: [event('ev2', 'volcanoes')] });
      throw new Error(`unexpected fetch: ${url}`);
    });

    const viaRoute = (await (await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events'))).json()) as {
      earthquakes: unknown[] | null;
      naturalEvents: unknown[] | null;
    };
    expect(viaRoute.earthquakes).toHaveLength(1);
    expect(viaRoute.naturalEvents).toBeNull();

    const direct = await fetchLivePlanetaryEvents();
    expect(direct?.earthquakes).toHaveLength(1);
    expect(direct?.naturalEvents).toBeNull();
  });

  it('canonicalizes /api/space-weather queries, caps partial-bundle TTL at 30s, and selectively recovers missing OVATION on client', async () => {
    const redirectRes = await getSpaceWeather(
      new Request('https://terra.local/api/space-weather?extra=1'),
    );
    expect(redirectRes.status).toBe(308);
    expect(redirectRes.headers.get('location')).toBe('/api/space-weather');

    // Partial failure: OVATION fails (503), Kp succeeds with a trailing invalid null entry before a valid 3.33
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('noaa down', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { time_tag: '2026-12-14T00:00:00', Kp: 3.33 },
            { time_tag: '2026-12-14T03:00:00', Kp: null },
          ]),
          { status: 200 },
        ),
      );

    const partialRes = await getSpaceWeather(new Request('https://terra.local/api/space-weather'));
    expect(partialRes.status).toBe(200);
    expect(partialRes.headers.get('cache-control')).toContain('s-maxage=30');
    const body = (await partialRes.json()) as {
      ovation: unknown;
      kp: unknown;
    };
    expect(body.ovation).toBeNull();
    expect(body.kp).not.toBeNull();

    vi.restoreAllMocks();

    // Client receives partial proxy payload (ovation: null, kp: valid) -> fetches ONLY OVATION directly
    const clientFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ovation: null,
            kp: [{ time_tag: '2026-12-14T00:00:00', Kp: 4.33 }],
            fetchedAtIso: '2026-12-14T01:00:00Z',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            'Observation Time': '2026-12-14T01:00:00Z',
            'Forecast Time': '2026-12-14T02:00:00Z',
            coordinates: [[18, 69, 44]],
          }),
          { status: 200 },
        ),
      );

    const recovered = await fetchLiveSpaceWeather();
    expect(clientFetch).toHaveBeenCalledTimes(2);
    expect(recovered?.kp?.kpIndex).toBeCloseTo(4.33, 2);
    expect(recovered?.ovation?.maxProb).toBe(44);
  });
});

// ---------------------------------------------------------------------------
// /api/weather, /api/place-search, /api/place-details
// ---------------------------------------------------------------------------

type RouteTable = Array<[RegExp, (url: string) => Response | Promise<Response>]>;

/** Routes mocked fetch calls by URL pattern; unmatched URLs reject like a network failure. */
function mockFetchRoutes(table: RouteTable) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    for (const [pattern, respond] of table) {
      if (pattern.test(url)) return respond(url);
    }
    throw new TypeError(`unmocked fetch ${url}`);
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** /api/orbits as a new server starts it: it remembers CelesTrak's answers from one request to the next. */
async function getOrbits(request: Request): Promise<Response> {
  vi.resetModules();
  return (await import('../../../api/orbits')).GET(request);
}

/** CelesTrak's one-row answer for the satellite the URL asks for. */
const orbitAnswer = (url: string) => [
  {
    NORAD_CAT_ID: Number(new URL(url).searchParams.get('CATNR')), EPOCH: '2026-12-31T12:07:17.243616',
    MEAN_MOTION: 15.50080265, ECCENTRICITY: 0.0006375, INCLINATION: 51.6328, RA_OF_ASC_NODE: 43.4281,
    ARG_OF_PERICENTER: 187.5296, MEAN_ANOMALY: 172.5598, BSTAR: 0.00014311, MEAN_MOTION_DOT: 0.00007745, MEAN_MOTION_DDOT: 0,
  },
];

const GEOCODING_TOKYO = {
  results: [
    { id: 1850147, name: 'Tokyo', latitude: 35.6895, longitude: 139.69171, elevation: 44, feature_code: 'PPLC', country_code: 'JP', timezone: 'Asia/Tokyo', population: 9733276, country: 'Japan', admin1: 'Tokyo' },
    { id: 2085290, name: 'Tokyo', latitude: -8.4, longitude: 147.15, elevation: -9999, feature_code: 'PPL', country_code: 'PG', timezone: 'Pacific/Port_Moresby', country: 'Papua New Guinea', admin1: 'Central Province' },
  ],
};

const WIKI_SEARCH_TOKYO = {
  query: {
    pages: [
      { pageid: 30057, title: 'Tokyo', index: 1, coordinates: [{ lat: 35.68972, lon: 139.69222, globe: 'earth', type: 'city', country: 'JP' }], thumbnail: { source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/Shinjuku.jpg/330px-Shinjuku.jpg?utm_source=en.wikipedia.org' }, description: 'Capital of Japan', pageprops: { wikibase_item: 'Q1490' } },
      { pageid: 1, title: 'Tokyo Tower', index: 2, coordinates: [{ lat: 35.6586, lon: 139.7454, globe: 'earth', type: 'landmark', country: 'JP' }], description: 'Tower in Minato, Tokyo' },
      { pageid: 2, title: 'Tokyo (disambiguation)', index: 3, pageprops: { disambiguation: '' } },
      { pageid: 3, title: 'Tokyo crater', index: 4, coordinates: [{ lat: 10, lon: 20, globe: 'mars' }] },
      { pageid: 4, title: 'Tokyo Story', index: 5, description: '1953 film' },
    ],
  },
};

describe('place & weather API routes', () => {
  it('place-search omits a population that rounds down to zero', async () => {
    mockFetchRoutes([
      [/geocoding-api\.open-meteo\.com/, () => json({ results: [{ id: 990001, name: 'Quillby', latitude: 12.5, longitude: 44.25, feature_code: 'PPL', country_code: 'YE', country: 'Yemen', population: 0.4 }] })],
      [/en\.wikipedia\.org\/w\/api\.php.*generator=search/, () => json({ query: { pages: [] } })],
    ]);
    const res = await getPlaceSearch(new Request('https://terra.local/api/place-search?q=quillby'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: Array<Record<string, unknown>> };
    const hit = body.results.find((r) => r.name === 'Quillby');
    expect(hit).toBeDefined();
    expect(hit?.population).toBeUndefined();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(metric).mockClear();
  });

  it('never assigns a later forecast to today when the local first day is incomplete', async () => {
    const data = {
      utc_offset_seconds: 32400,
      current: { time: '2026-12-15T00:15', temperature_2m: 7, wind_speed_10m: 4 },
      daily: {
        time: ['2026-12-15', '2026-12-16', '2026-12-17'],
        weather_code: [null, 3, 0],
        temperature_2m_max: [10, 14, 18],
        temperature_2m_min: [6, 8, 12],
      },
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(data));
    const proxy = await getWeather(new Request('https://terra.local/api/weather?lat=35.7&lon=139.7'));
    fetchMock.mockRejectedValueOnce(new TypeError('proxy offline'));
    const fallback = await fetchSurfaceWeather(35.7, 139.7);
    for (const weather of [await proxy.json(), fallback]) {
      expect(weather).toMatchObject({
        dailyHighC: null, dailyLowC: null, forecastDateLocal: '2026-12-15',
        observedTimeUtc: '2026-12-14T15:15:00.000Z',
      });
      expect(weather.dailyForecast[0].date).toBe('2026-12-16');
      expect(weather.dailyForecast).toHaveLength(2);
    }
  });

  it('does not cache a failed reverse lookup as open ocean', async () => {
    mockFetchRoutes([[/generator=geosearch/, () => json({ error: { code: 'ratelimited' } })]]);
    const response = await getPlaceDetails(new Request('https://terra.local/api/place-details?lat=48.86&lon=2.29'));
    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('/api/weather adds timezone, is_day, today high/low, sunrise/sunset and a 3-day outlook (UTC via utc_offset_seconds)', async () => {
    const fetchMock = mockFetchRoutes([
      [
        /api\.open-meteo\.com\/v1\/forecast/,
        () =>
          json({
            timezone: 'Asia/Tokyo',
            timezone_abbreviation: 'GMT+9',
            utc_offset_seconds: 32400,
            current: { time: '2026-12-14T09:45', temperature_2m: 8, apparent_temperature: 6, relative_humidity_2m: 50, weather_code: 1, cloud_cover: 10, surface_pressure: 1020, wind_speed_10m: 7, wind_direction_10m: 90, is_day: 1 },
            daily: {
              time: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
              weather_code: [1, 61, null, 3],
              temperature_2m_max: [12.1, 10, 9, 8],
              temperature_2m_min: [3.4, 4, 2, 1],
              sunrise: ['2026-12-14T06:41', '2026-12-15T06:42', '2026-12-16T06:42', '2026-12-17T06:43'],
              sunset: ['2026-12-14T16:28', '2026-12-15T16:29', '2026-12-16T16:29', '2026-12-17T16:30'],
              uv_index_max: [2.5, 1.2, null, 2],
              precipitation_probability_max: [5, 80, 10, null],
            },
          }),
      ],
    ]);
    const res = await getWeather(new Request('https://terra.local/api/weather?lat=35.7&lon=139.7'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/timezone=auto/);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/is_day/);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/forecast_days=3/);
    // Legacy contract preserved
    expect(body.temperatureC).toBe(8);
    expect(body.windSpeedKmh).toBe(7);
    expect(body.observedTimeUtc).toBe('2026-12-14T00:45:00.000Z');
    // New optional fields
    expect(body.timezone).toBe('Asia/Tokyo');
    expect(body.timezoneAbbreviation).toBe('GMT+9');
    expect(body.utcOffsetSeconds).toBe(32400);
    expect(body.isDay).toBe(true);
    expect(body.dailyHighC).toBe(12.1);
    expect(body.dailyLowC).toBe(3.4);
    expect(body.sunriseLocal).toBe('2026-12-14T06:41');
    expect(body.sunsetLocal).toBe('2026-12-14T16:28');
    const days = body.dailyForecast as Array<Record<string, unknown>>;
    // Day 3 lacks a weather code → skipped; capped at 3 days
    expect(days.map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-17']);
    expect(days[1]).toMatchObject({ weatherCode: 61, precipProbMax: 80, uvIndexMax: 1.2 });
    expect(days[2].precipProbMax).toBeNull();
    expect(metric).toHaveBeenCalledWith('weather.fetch', 1, { outcome: 'success' });
    expect(metric).toHaveBeenCalledWith('weather.duration_ms', expect.any(Number), { outcome: 'success' });
  });

  it('/api/place-search validates, 308-canonicalizes, merges Open-Meteo + Wikipedia within 25 km and emits metrics', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    expect((await getPlaceSearch(new Request('https://terra.local/api/place-search?q=a'))).status).toBe(400);
    expect((await getPlaceSearch(new Request('https://terra.local/api/place-search'))).status).toBe(400);
    const long = await getPlaceSearch(new Request(`https://terra.local/api/place-search?q=${'x'.repeat(81)}`));
    expect(long.status).toBe(400);
    expect(long.headers.get('cache-control')).toBe('no-store');

    const redirect = await getPlaceSearch(new Request('https://terra.local/api/place-search?q=%20%20New%20%20York%20'));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('/api/place-search?q=new%20york');
    expect(redirect.headers.get('cache-control')).toContain('s-maxage=86400');
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();

    mockFetchRoutes([
      [/geocoding-api\.open-meteo\.com/, () => json(GEOCODING_TOKYO)],
      [/en\.wikipedia\.org\/w\/api\.php.*generator=search/, () => json(WIKI_SEARCH_TOKYO)],
    ]);
    const res = await getPlaceSearch(new Request('https://terra.local/api/place-search?q=tokyo'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=3600');
    const body = (await res.json()) as { query: string; results: Array<Record<string, unknown>>; partial?: boolean };
    expect(body.query).toBe('tokyo');
    expect(body.partial).toBeUndefined();
    const [first] = body.results;
    // Geocoding Tokyo + Wikipedia Tokyo merged into one enriched entry
    expect(first).toMatchObject({ name: 'Tokyo', countryCode: 'JP', country: 'Japan', category: 'city', wikiTitle: 'Tokyo', wikidataId: 'Q1490', timezone: 'Asia/Tokyo', population: 9733276, elevationM: 44, region: 'Asia', source: 'remote' });
    expect(first.thumbnailUrl).toBe('https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/Shinjuku.jpg/330px-Shinjuku.jpg');
    expect(body.results.filter((r) => r.name === 'Tokyo' && r.countryCode === 'JP')).toHaveLength(1);
    // -9999 coastal sentinel → null; disambiguation / Mars / coordinate-less pages dropped
    expect(body.results.find((r) => r.countryCode === 'PG')?.elevationM).toBeNull();
    const names = body.results.map((r) => r.name);
    expect(names).toContain('Tokyo Tower');
    expect(names).not.toContain('Tokyo crater');
    expect(names).not.toContain('Tokyo Story');
    expect(names.some((n) => String(n).includes('disambiguation'))).toBe(false);
    expect(metric).toHaveBeenCalledWith('place_search.fetch', 1, { outcome: 'success' });
    expect(metric).toHaveBeenCalledWith('place_search.duration_ms', expect.any(Number), { outcome: 'success' });
  });

  it('/api/place-search reports partial when one upstream fails, 502 when both fail, empty when nothing matches', async () => {
    mockFetchRoutes([
      [/geocoding-api/, () => new Response('boom', { status: 500 })],
      [/generator=search/, () => json(WIKI_SEARCH_TOKYO)],
    ]);
    const partial = await getPlaceSearch(new Request('https://terra.local/api/place-search?q=tokyo'));
    const partialBody = (await partial.json()) as { partial?: boolean; results: unknown[] };
    expect(partialBody.partial).toBe(true);
    expect(partialBody.results.length).toBeGreaterThan(0);
    expect(partial.headers.get('cache-control')).toContain('s-maxage=120');
    expect(metric).toHaveBeenCalledWith('place_search.fetch', 1, { outcome: 'partial' });
    vi.restoreAllMocks();

    mockFetchRoutes([]);
    const failed = await getPlaceSearch(new Request('https://terra.local/api/place-search?q=tokyo'));
    expect(failed.status).toBe(502);
    expect(failed.headers.get('cache-control')).toBe('no-store');
    expect(metric).toHaveBeenCalledWith('place_search.fetch', 1, { outcome: 'error' });
    vi.restoreAllMocks();

    mockFetchRoutes([
      [/geocoding-api/, () => json({ generationtime_ms: 0.1 })],
      [/generator=search/, () => json({ batchcomplete: true })],
    ]);
    const empty = await getPlaceSearch(new Request('https://terra.local/api/place-search?q=zzqxv'));
    expect(empty.status).toBe(200);
    expect(((await empty.json()) as { results: unknown[] }).results).toEqual([]);
    expect(metric).toHaveBeenCalledWith('place_search.fetch', 1, { outcome: 'empty' });
  });

  const SUMMARY_EIFFEL = {
    type: 'standard',
    title: 'Eiffel Tower',
    wikibase_item: 'Q243',
    description: 'Tower in Paris, France',
    extract: 'The Eiffel Tower is a wrought-iron lattice tower on the Champ de Mars in Paris, France.',
    coordinates: { lat: 48.85822, lon: 2.2945 },
    thumbnail: { source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel.jpg/330px-Tour_Eiffel.jpg?utm_source=x', width: 330, height: 500 },
    originalimage: { source: 'https://upload.wikimedia.org/wikipedia/commons/8/85/Tour_Eiffel.jpg', width: 2000, height: 3000 },
    content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Eiffel_Tower' } },
  };
  const MEDIA_EIFFEL = {
    items: [
      { title: 'File:Eiffel_Tower_logo.svg', type: 'image', showInGallery: true, srcset: [{ src: '//thumb.wikimedia.org/wikipedia/en/thumb/b/ba/Eiffel_Tower_logo.svg/120px-Eiffel_Tower_logo.svg.png', scale: '1x' }] },
      { title: 'File:Tour_Eiffel.jpg', leadImage: true, type: 'image', showInGallery: true, srcset: [{ src: '//thumb.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel.jpg/500px-Tour_Eiffel.jpg?utm_source=en.wikipedia.org', scale: '1x' }, { src: '//thumb.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel.jpg/1280px-Tour_Eiffel.jpg', scale: '2x' }] },
      { title: 'File:Paris_location_map.png', type: 'image', srcset: [{ src: '//thumb.wikimedia.org/wikipedia/commons/thumb/a/aa/Paris_location_map.png/500px-Paris_location_map.png', scale: '1x' }] },
      { title: 'File:Eiffel_night.jpg', type: 'image', caption: { text: 'At night' }, srcset: [{ src: '//thumb.wikimedia.org/wikipedia/commons/thumb/3/32/Eiffel_night.jpg/500px-Eiffel_night.jpg', scale: '1x' }, { src: 'http://evil.example.com/x.jpg', scale: '2x' }] },
      { title: 'File:Flag_of_France.svg', type: 'image', srcset: [{ src: '//upload.wikimedia.org/wikipedia/commons/c/c3/Flag_of_France.svg', scale: '1x' }] },
      { title: 'File:Odd_width.jpg', type: 'image', srcset: [{ src: '//thumb.wikimedia.org/wikipedia/commons/thumb/1/11/Odd_width.jpg/640px-Odd_width.jpg', scale: '1x' }] },
      { title: 'File:Video.webm', type: 'video', srcset: [] },
    ],
  };
  const GEOSEARCH_EIFFEL = {
    query: {
      pages: [
        { pageid: 9232, title: 'Eiffel Tower', coordinates: [{ lat: 48.85822, lon: 2.2945, globe: 'earth', country: 'FR' }] },
        { pageid: 1, title: "Pont d'Iéna", coordinates: [{ lat: 48.85972, lon: 2.29222, globe: 'earth', country: 'FR', type: 'landmark' }], description: 'Bridge in Paris', thumbnail: { source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/p/pi/Pont.jpg/120px-Pont.jpg' } },
        { pageid: 2, title: 'Champ de Mars', coordinates: [{ lat: 48.8556, lon: 2.2986, globe: 'earth', country: 'FR' }], description: 'Public green space in Paris' },
        { pageid: 3, title: '1900 Paris bombing', coordinates: [{ lat: 48.858, lon: 2.295, globe: 'earth', type: 'event' }], description: 'Terrorist attack' },
      ],
    },
  };
  const WIKIDATA_EIFFEL = {
    entities: {
      Q243: {
        claims: {
          P2048: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: { amount: '+1083', unit: 'http://www.wikidata.org/entity/Q3710' } } } }],
          P571: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: { time: '+1887-01-28T00:00:00Z' } } } }],
          P2046: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: { amount: '+1.25', unit: 'http://www.wikidata.org/entity/Q35852' } } } }],
          P1435: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: { id: 'Q9259' } } } }],
          P856: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value: 'https://www.toureiffel.paris' } } }],
        },
      },
    },
  };

  it('/api/place-details title mode aggregates summary, filtered gallery, nearby and Wikidata facts', async () => {
    const bad = await getPlaceDetails(new Request('https://terra.local/api/place-details?lat=100&lon=0'));
    expect(bad.status).toBe(400);
    expect((await getPlaceDetails(new Request('https://terra.local/api/place-details?lat=10'))).status).toBe(400);
    expect((await getPlaceDetails(new Request('https://terra.local/api/place-details'))).status).toBe(400);
    expect((await getPlaceDetails(new Request('https://terra.local/api/place-details?title=Tokyo&qid=bogus'))).status).toBe(400);

    const redirect = await getPlaceDetails(
      new Request('https://terra.local/api/place-details?cc=fr&lon=2.29451&title=Eiffel%20Tower&lat=48.85822'),
    );
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('/api/place-details?title=Eiffel_Tower&lat=48.86&lon=2.29&cc=FR');

    mockFetchRoutes([
      [/rest_v1\/page\/summary\/Eiffel_Tower/, () => json(SUMMARY_EIFFEL)],
      [/rest_v1\/page\/media-list\/Eiffel_Tower/, () => json(MEDIA_EIFFEL)],
      [/generator=geosearch/, () => json(GEOSEARCH_EIFFEL)],
      [/wikidata\.org.*ids=Q243/, () => json(WIKIDATA_EIFFEL)],
    ]);
    const res = await getPlaceDetails(new Request('https://terra.local/api/place-details?title=Eiffel_Tower&lat=48.86&lon=2.29'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=43200');
    const { details, partial } = (await res.json()) as { details: Record<string, any>; partial?: boolean };
    expect(partial).toBeUndefined();
    expect(details).toMatchObject({
      title: 'Eiffel Tower',
      subtitle: 'Tower in Paris, France',
      wikiTitle: 'Eiffel Tower',
      wikidataId: 'Q243',
      countryCode: 'FR',
      wikipediaUrl: 'https://en.wikipedia.org/wiki/Eiffel_Tower',
      resolvedLat: 48.85822,
      resolvedLon: 2.2945,
      source: 'wikipedia',
    });
    // Gallery: lead photo first, SVG/logo/map/flag/video excluded, `//` normalized, tracking stripped, standard widths only
    const photos = details.photos as Array<Record<string, string>>;
    expect(photos.map((p) => p.title)).toEqual(['File:Tour_Eiffel.jpg', 'File:Eiffel_night.jpg', 'File:Odd_width.jpg']);
    expect(photos[0].thumbUrl).toBe('https://thumb.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel.jpg/500px-Tour_Eiffel.jpg');
    expect(photos[0].fullUrl).toBe('https://thumb.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel.jpg/1280px-Tour_Eiffel.jpg');
    expect(photos[1]).toMatchObject({ caption: 'At night', commonsUrl: 'https://commons.wikimedia.org/wiki/File:Eiffel_night.jpg' });
    expect(photos[2].thumbUrl).toContain('/500px-Odd_width.jpg');
    expect(photos.every((p) => p.thumbUrl.startsWith('https://') && !p.fullUrl.includes('evil'))).toBe(true);
    expect(details.heroImageUrl).toBe(photos[0].fullUrl);
    expect(details.thumbnailUrl).toBe('https://thumb.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel.jpg/330px-Tour_Eiffel.jpg');
    // Nearby: self and event articles excluded, sorted by distance
    const nearby = details.nearby as Array<Record<string, unknown>>;
    expect(nearby.map((n) => n.title)).toEqual(["Pont d'Iéna", 'Champ de Mars']);
    expect(nearby[0]).toMatchObject({ wikiTitle: "Pont d'Iéna", countryCode: 'FR', distanceKm: 0.2 });
    // Wikidata facts: ft→m, ha→km², year, UNESCO, https website
    expect(details.facts).toEqual({
      heightM: 330.1,
      areaKm2: 0.01,
      inceptionYear: '1887',
      isUnescoHeritage: true,
      officialWebsite: 'https://www.toureiffel.paris/',
    });
    expect(metric).toHaveBeenCalledWith('place_details.fetch', 1, { outcome: 'success', mode: 'title' });
    expect(metric).toHaveBeenCalledWith('place_details.duration_ms', expect.any(Number), { outcome: 'success', mode: 'title' });
  });

  it('/api/place-details reverse mode resolves the nearest article, returns details:null on open ocean, and flags partial/error', async () => {
    // Nearest visitable article to (48.86, 2.29) is the Eiffel Tower once the closer event article is skipped
    const geoNoBridge = { query: { pages: GEOSEARCH_EIFFEL.query.pages.filter((p) => p.title !== "Pont d'Iéna") } };
    mockFetchRoutes([
      [/generator=geosearch/, () => json(geoNoBridge)],
      [/rest_v1\/page\/summary\/Eiffel_Tower/, () => json(SUMMARY_EIFFEL)],
      [/rest_v1\/page\/media-list/, () => new Response('down', { status: 503 })],
      [/wikidata\.org/, () => json(WIKIDATA_EIFFEL)],
    ]);
    const reverse = await getPlaceDetails(new Request('https://terra.local/api/place-details?lat=48.86&lon=2.29'));
    expect(reverse.status).toBe(200);
    const reverseBody = (await reverse.json()) as { details: Record<string, any>; partial?: boolean };
    expect(reverseBody.details.title).toBe('Eiffel Tower');
    expect(reverseBody.details.photos).toEqual([]);
    expect(reverseBody.details.heroImageUrl).toContain('/1280px-Tour_Eiffel.jpg');
    expect(reverseBody.partial).toBe(true);
    expect(reverse.headers.get('cache-control')).toContain('s-maxage=300');
    expect(metric).toHaveBeenCalledWith('place_details.fetch', 1, { outcome: 'partial', mode: 'reverse' });
    vi.restoreAllMocks();

    mockFetchRoutes([[/generator=geosearch/, () => json({ batchcomplete: true })]]);
    const ocean = await getPlaceDetails(new Request('https://terra.local/api/place-details?lat=-30&lon=-140'));
    expect(ocean.status).toBe(200);
    expect(((await ocean.json()) as { details: unknown }).details).toBeNull();
    expect(metric).toHaveBeenCalledWith('place_details.fetch', 1, { outcome: 'empty', mode: 'reverse' });
    vi.restoreAllMocks();

    // Missing title (404) is a normal empty answer, not an upstream error
    mockFetchRoutes([[/rest_v1\/page\/summary/, () => json({ type: 'https://mediawiki.org/wiki/HyperSwitch/errors/not_found' }, 404)]]);
    const missing = await getPlaceDetails(new Request('https://terra.local/api/place-details?title=No_Such_Place_Xyz'));
    expect(missing.status).toBe(200);
    expect(((await missing.json()) as { details: unknown }).details).toBeNull();
    vi.restoreAllMocks();

    mockFetchRoutes([]);
    const down = await getPlaceDetails(new Request('https://terra.local/api/place-details?title=Tokyo'));
    expect(down.status).toBe(502);
    expect(down.headers.get('cache-control')).toBe('no-store');
    expect(metric).toHaveBeenCalledWith('place_details.fetch', 1, { outcome: 'error', mode: 'title' });
  });

  it('serves place names containing an apostrophe instead of 308-redirecting to themselves forever', async () => {
    mockFetchRoutes([]);
    // WHATWG URLs always serialize `'` in a query as %27, so that is the only form the routes ever see.
    for (const first of [
      "https://terra.local/api/place-search?q=xi'an",
      "https://terra.local/api/place-details?title=Xi'an",
    ]) {
      const handler = first.includes('place-search') ? getPlaceSearch : getPlaceDetails;
      let res = await handler(new Request(first));
      if (res.status === 308) {
        res = await handler(new Request(new URL(res.headers.get('location') as string, first)));
      }
      expect(res.status).not.toBe(308);
      expect(res.status).not.toBe(400);
    }
  });
});

describe('API Cache-Control header policy', () => {
  const DETAILS_SUMMARY = {
    type: 'standard',
    title: 'Eiffel Tower',
    wikibase_item: 'Q243',
    description: 'Tower in Paris, France',
    extract: 'The Eiffel Tower is a wrought-iron lattice tower in Paris.',
    coordinates: { lat: 48.85822, lon: 2.2945 },
    content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Eiffel_Tower' } },
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(metric).mockClear();
  });

  it('sets exact complete 200 Cache-Control headers and omits CDN-Cache-Control on all 6 routes', async () => {
    mockFetchRoutes([
      [
        /api\.open-meteo\.com\/v1\/forecast/,
        () => json({ current: { time: '2026-12-14T00:45Z', temperature_2m: 6.2, wind_speed_10m: 6.5 } }),
      ],
      [/geocoding-api\.open-meteo\.com/, () => json(GEOCODING_TOKYO)],
      [/en\.wikipedia\.org\/w\/api\.php.*generator=search/, () => json(WIKI_SEARCH_TOKYO)],
      [/rest_v1\/page\/summary\/Eiffel_Tower/, () => json(DETAILS_SUMMARY)],
      [/rest_v1\/page\/media-list\/Eiffel_Tower/, () => json({ items: [] })],
      [/generator=geosearch/, () => json({ query: { pages: [] } })],
      [/wikidata\.org.*ids=Q243/, () => json({ entities: { Q243: { claims: {} } } })],
      [/earthquake\.usgs\.gov/, () => json({ features: [] })],
      [/eonet\.gsfc\.nasa\.gov/, () => json({ events: [] })],
      [
        /ovation_aurora_latest\.json/,
        () =>
          json({
            'Observation Time': '2026-12-14T01:00:00Z',
            'Forecast Time': '2026-12-14T02:00:00Z',
            coordinates: [[18, 69, 44]],
          }),
      ],
      [/noaa-planetary-k-index\.json/, () => json([{ time_tag: '2026-12-14T00:00:00', Kp: 3.33 }])],
      [/celestrak\.org/, (url) => json(orbitAnswer(url))],
    ]);

    const cases: Array<{
      name: string;
      res: Response;
      expectedCacheControl: string;
      assertComplete: (body: Record<string, unknown>) => void;
    }> = [
      {
        name: '/api/weather',
        res: await getWeather(new Request('https://terra.local/api/weather?lat=35.7&lon=139.7')),
        expectedCacheControl: 'public, max-age=180, s-maxage=300, stale-while-revalidate=600, stale-if-error=1800',
        assertComplete: (body) => expect(body.temperatureC).toBe(6.2),
      },
      {
        name: '/api/place-search',
        res: await getPlaceSearch(new Request('https://terra.local/api/place-search?q=tokyo')),
        expectedCacheControl: 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400',
        assertComplete: (body) => expect(body.partial).toBeUndefined(),
      },
      {
        name: '/api/place-details',
        res: await getPlaceDetails(new Request('https://terra.local/api/place-details?title=Eiffel_Tower&lat=48.86&lon=2.29')),
        expectedCacheControl: 'public, max-age=300, s-maxage=43200, stale-while-revalidate=86400, stale-if-error=86400',
        assertComplete: (body) => expect(body.partial).toBeUndefined(),
      },
      {
        name: '/api/planetary-events',
        res: await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events')),
        expectedCacheControl: 'public, max-age=180, s-maxage=300, stale-while-revalidate=3600, stale-if-error=7200',
        assertComplete: (body) => {
          expect(body.earthquakes).not.toBeNull();
          expect(body.naturalEvents).not.toBeNull();
        },
      },
      {
        name: '/api/space-weather',
        res: await getSpaceWeather(new Request('https://terra.local/api/space-weather')),
        expectedCacheControl: 'public, max-age=180, s-maxage=300, stale-while-revalidate=600, stale-if-error=3600',
        assertComplete: (body) => {
          expect(body.ovation).not.toBeNull();
          expect(body.kp).not.toBeNull();
        },
      },
      {
        name: '/api/orbits',
        res: await getOrbits(new Request('https://terra.local/api/orbits')),
        expectedCacheControl: 'public, max-age=3600, s-maxage=7200, stale-while-revalidate=21600, stale-if-error=86400',
        assertComplete: (body) => expect(body.orbits).toHaveLength(8),
      },
    ];

    for (const { name, res, expectedCacheControl, assertComplete } of cases) {
      expect(res.status, name).toBe(200);
      expect(res.headers.get('cache-control'), name).toBe(expectedCacheControl);
      expect(res.headers.get('cdn-cache-control'), name).toBeNull();
      expect(res.headers.get('vercel-cdn-cache-control'), name).toBeNull();
      assertComplete((await res.json()) as Record<string, unknown>);
    }
  });

  it('sets exact 308 redirect Cache-Control header on all 6 routes', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const redirects: Array<[string, Response]> = [
      ['/api/weather', await getWeather(new Request('https://terra.local/api/weather?lat=35.6762&lon=139.6503'))],
      ['/api/place-search', await getPlaceSearch(new Request('https://terra.local/api/place-search?q=%20Tokyo%20'))],
      [
        '/api/place-details',
        await getPlaceDetails(
          new Request('https://terra.local/api/place-details?cc=fr&lon=2.2945&title=Eiffel%20Tower&lat=48.8582'),
        ),
      ],
      ['/api/planetary-events', await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events?v=1'))],
      ['/api/space-weather', await getSpaceWeather(new Request('https://terra.local/api/space-weather?v=1'))],
      ['/api/orbits', await getOrbits(new Request('https://terra.local/api/orbits?v=1'))],
    ];

    for (const [name, res] of redirects) {
      expect(res.status, name).toBe(308);
      expect(res.headers.get('cache-control'), name).toBe('public, max-age=3600, s-maxage=86400');
      expect(res.headers.get('cdn-cache-control'), name).toBeNull();
      expect(res.headers.get('vercel-cdn-cache-control'), name).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps partial 200 Cache-Control headers unchanged and free of browser max-age or stale-if-error on all 5 partial-capable routes', async () => {
    mockFetchRoutes([
      [/geocoding-api\.open-meteo\.com/, () => new Response('down', { status: 503 })],
      [/en\.wikipedia\.org\/w\/api\.php.*generator=search/, () => json(WIKI_SEARCH_TOKYO)],
      [/rest_v1\/page\/summary\/Eiffel_Tower/, () => json(DETAILS_SUMMARY)],
      [/rest_v1\/page\/media-list\/Eiffel_Tower/, () => new Response('down', { status: 503 })],
      [/generator=geosearch/, () => json({ query: { pages: [] } })],
      [/wikidata\.org.*ids=Q243/, () => json({ entities: { Q243: { claims: {} } } })],
      [/earthquake\.usgs\.gov/, () => json({ features: [] })],
      [/eonet\.gsfc\.nasa\.gov/, () => new Response('down', { status: 503 })],
      [/ovation_aurora_latest\.json/, () => new Response('down', { status: 503 })],
      [/noaa-planetary-k-index\.json/, () => json([{ time_tag: '2026-12-14T00:00:00', Kp: 3.33 }])],
      [/celestrak\.org.*CATNR=25544/, () => new Response('down', { status: 503 })],
      [/celestrak\.org/, (url) => json(orbitAnswer(url))],
    ]);

    const partialCases: Array<{
      name: string;
      res: Response;
      expectedCacheControl: string;
      assertPartial: (body: Record<string, unknown>) => void;
    }> = [
      {
        name: '/api/place-search',
        res: await getPlaceSearch(new Request('https://terra.local/api/place-search?q=tokyo')),
        expectedCacheControl: 'public, s-maxage=120, stale-while-revalidate=600',
        assertPartial: (body) => expect(body.partial).toBe(true),
      },
      {
        name: '/api/place-details',
        res: await getPlaceDetails(new Request('https://terra.local/api/place-details?title=Eiffel_Tower&lat=48.86&lon=2.29')),
        expectedCacheControl: 'public, s-maxage=300, stale-while-revalidate=3600',
        assertPartial: (body) => expect(body.partial).toBe(true),
      },
      {
        name: '/api/planetary-events',
        res: await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events')),
        expectedCacheControl: 'public, s-maxage=30, stale-while-revalidate=60',
        assertPartial: (body) => {
          expect(body.earthquakes).not.toBeNull();
          expect(body.naturalEvents).toBeNull();
        },
      },
      {
        name: '/api/space-weather',
        res: await getSpaceWeather(new Request('https://terra.local/api/space-weather')),
        expectedCacheControl: 'public, s-maxage=30, stale-while-revalidate=60',
        assertPartial: (body) => {
          expect(body.ovation).toBeNull();
          expect(body.kp).not.toBeNull();
        },
      },
      {
        name: '/api/orbits',
        res: await getOrbits(new Request('https://terra.local/api/orbits')),
        expectedCacheControl: 'public, s-maxage=300, stale-while-revalidate=600',
        assertPartial: (body) => expect(body.orbits).toHaveLength(7),
      },
    ];

    for (const { name, res, expectedCacheControl, assertPartial } of partialCases) {
      expect(res.status, name).toBe(200);
      const cacheControl = res.headers.get('cache-control');
      expect(cacheControl, name).toBe(expectedCacheControl);
      expect(cacheControl, `${name} must not set browser max-age`).not.toMatch(/(?:^|,\s*)max-age=/);
      expect(cacheControl, `${name} must not set stale-if-error`).not.toContain('stale-if-error=');
      expect(res.headers.get('cdn-cache-control'), name).toBeNull();
      assertPartial((await res.json()) as Record<string, unknown>);
    }
  });

  it('keeps exact no-store Cache-Control on 400 and 502 error responses across all routes', async () => {
    const badRequests: Array<[string, Response]> = [
      ['/api/weather 400', await getWeather(new Request('https://terra.local/api/weather?lat=999&lon=0'))],
      ['/api/place-search 400', await getPlaceSearch(new Request('https://terra.local/api/place-search?q=a'))],
      ['/api/place-details 400', await getPlaceDetails(new Request('https://terra.local/api/place-details?lat=100&lon=0'))],
    ];
    for (const [name, res] of badRequests) {
      expect(res.status, name).toBe(400);
      expect(res.headers.get('cache-control'), name).toBe('no-store');
      expect(res.headers.get('cdn-cache-control'), name).toBeNull();
    }

    mockFetchRoutes([]);
    const upstreamFailures: Array<[string, Response]> = [
      ['/api/weather 502', await getWeather(new Request('https://terra.local/api/weather?lat=35.7&lon=139.7'))],
      ['/api/place-search 502', await getPlaceSearch(new Request('https://terra.local/api/place-search?q=tokyo'))],
      [
        '/api/place-details 502',
        await getPlaceDetails(new Request('https://terra.local/api/place-details?title=Eiffel_Tower&lat=48.86&lon=2.29')),
      ],
      ['/api/planetary-events 502', await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events'))],
      ['/api/space-weather 502', await getSpaceWeather(new Request('https://terra.local/api/space-weather'))],
      ['/api/orbits 502', await getOrbits(new Request('https://terra.local/api/orbits'))],
    ];
    for (const [name, res] of upstreamFailures) {
      expect(res.status, name).toBe(502);
      expect(res.headers.get('cache-control'), name).toBe('no-store');
      expect(res.headers.get('cdn-cache-control'), name).toBeNull();
    }
  });
});
