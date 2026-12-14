import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getPlanetaryEvents } from '../../../api/planetary-events';
import { GET as getWeather } from '../../../api/weather';

describe('Vercel API route handlers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates lat/lon and rounds coordinates to 0.1° in /api/weather', async () => {
    const badRes = await getWeather(new Request('https://terra.local/api/weather?lat=120&lon=10'));
    expect(badRes.status).toBe(400);
    const blankRes = await getWeather(new Request('https://terra.local/api/weather?lat=&lon='));
    expect(blankRes.status).toBe(400);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          current: {
            time: '2026-12-14T00:45',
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

    const okRes = await getWeather(
      new Request('https://terra.local/api/weather?lat=35.6762&lon=139.6503'),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('cache-control')).toContain('s-maxage=300');
    const body = (await okRes.json()) as Record<string, unknown>;
    expect(body.lat).toBe(35.7);
    expect(body.lon).toBe(139.7);
    expect(body.temperatureC).toBe(6.2);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('latitude=35.7&longitude=139.7'),
      expect.anything(),
    );
  });

  it('aggregates and compacts USGS + NASA EONET payloads in /api/planetary-events', async () => {
    vi.spyOn(globalThis, 'fetch')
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
      );

    const res = await getPlanetaryEvents();
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      earthquakes: { id: string; mag: number }[];
      naturalEvents: { id: string; category: string }[];
    };
    expect(json.earthquakes).toHaveLength(1);
    expect(json.earthquakes[0].mag).toBe(5.1);
    expect(json.naturalEvents).toHaveLength(1);
    expect(json.naturalEvents[0].category).toBe('severeStorms');
  });
});
