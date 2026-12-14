import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getPlanetaryEvents } from '../../../api/planetary-events';
import { GET as getSpaceWeather } from '../../../api/space-weather';
import { GET as getWeather } from '../../../api/weather';
import { fetchLivePlanetaryEvents } from '@/services/planetaryEventsService';
import { fetchLiveSpaceWeather } from '@/services/spaceWeatherService';
import { fetchSurfaceWeather } from '@/services/weatherService';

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
    expect(res1?.conditionLabel).toBe('Partly Cloudy');
    expect(res1?.windCompass).toBe('SW');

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

    // Case 5: null optional surface_pressure defaults to 1013 hPa instead of 0 hPa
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
    expect(res5?.temperatureC).toBe(9.4);
    expect(res5?.apparentTempC).toBe(9.4);
    expect(res5?.pressureHpa).toBe(1013);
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

    // Client retries only the failed EONET feed directly (2 category queries) and preserves proxy fetchedAtIso on failure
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
    expect(clientBundle?.fetchedAtIso).toBe('2026-12-14T01:00:00Z');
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
