/**
 * Weather the provider didn't send stays unknown. Each field of an Open-Meteo response is damaged in
 * several ways and sent down both paths the app uses: the /api/weather route and then the browser,
 * and the browser's direct fallback to Open-Meteo. Damage may only turn values into null.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getWeather } from '../../../api/weather';
import { fetchSurfaceWeather } from '@/services/weatherService';

vi.mock('@vercel/functions', () => ({ metric: vi.fn() }));

type Json = Record<string, unknown>;

const response = (): Json => ({
  timezone: 'Europe/Paris',
  timezone_abbreviation: 'GMT+1',
  utc_offset_seconds: 3600,
  current: {
    time: '2026-12-14T09:45',
    temperature_2m: 9.4,
    apparent_temperature: 7.1,
    relative_humidity_2m: 81,
    weather_code: 3,
    cloud_cover: 92,
    surface_pressure: 1008.6,
    wind_speed_10m: 12.2,
    wind_direction_10m: 225,
    is_day: 1,
  },
  daily: {
    time: ['2026-12-14', '2026-12-15', '2026-12-16'],
    weather_code: [3, 61, 2],
    temperature_2m_max: [11, 10, 9],
    temperature_2m_min: [5, 6, 4],
    sunrise: ['2026-12-14T08:37', '2026-12-15T08:38', '2026-12-16T08:39'],
    sunset: ['2026-12-14T16:53', '2026-12-15T16:53', '2026-12-16T16:54'],
    uv_index_max: [1, 1.5, 2],
    precipitation_probability_max: [10, 80, 5],
  },
});

const MISSING = Symbol('missing');
const NUMBER_DAMAGE = [MISSING, null, 'n/a', {}] as const;
const TEXT_DAMAGE = [MISSING, null, 42, {}] as const;

/** Where a value sits in the response, what damage it can take, and what must become null. */
const FIELDS: Array<{ path: Array<string | number>; damage: readonly unknown[]; becomesNull: string[] | 'no weather' }> = [
  { path: ['current', 'temperature_2m'], damage: NUMBER_DAMAGE, becomesNull: 'no weather' },
  { path: ['current', 'wind_speed_10m'], damage: NUMBER_DAMAGE, becomesNull: 'no weather' },
  { path: ['current', 'apparent_temperature'], damage: NUMBER_DAMAGE, becomesNull: ['apparentTempC'] },
  { path: ['current', 'relative_humidity_2m'], damage: NUMBER_DAMAGE, becomesNull: ['humidityPct'] },
  { path: ['current', 'weather_code'], damage: NUMBER_DAMAGE, becomesNull: ['weatherCode'] },
  { path: ['current', 'cloud_cover'], damage: NUMBER_DAMAGE, becomesNull: ['cloudCoverPct'] },
  { path: ['current', 'surface_pressure'], damage: NUMBER_DAMAGE, becomesNull: ['pressureHpa'] },
  { path: ['current', 'wind_direction_10m'], damage: NUMBER_DAMAGE, becomesNull: ['windDirectionDeg'] },
  { path: ['current', 'is_day'], damage: [...NUMBER_DAMAGE, 2], becomesNull: ['isDay'] },
  { path: ['current', 'time'], damage: TEXT_DAMAGE, becomesNull: ['observedTimeUtc'] },
  { path: ['utc_offset_seconds'], damage: NUMBER_DAMAGE, becomesNull: ['utcOffsetSeconds', 'observedTimeUtc'] },
  { path: ['timezone'], damage: TEXT_DAMAGE, becomesNull: ['timezone'] },
  { path: ['timezone_abbreviation'], damage: TEXT_DAMAGE, becomesNull: ['timezoneAbbreviation'] },
  { path: ['daily', 'time', 0], damage: TEXT_DAMAGE, becomesNull: ['forecastDateLocal', 'dailyHighC', 'dailyLowC'] },
  { path: ['daily', 'temperature_2m_max', 0], damage: NUMBER_DAMAGE, becomesNull: ['dailyHighC'] },
  { path: ['daily', 'temperature_2m_min', 0], damage: NUMBER_DAMAGE, becomesNull: ['dailyLowC'] },
  { path: ['daily', 'sunrise', 0], damage: TEXT_DAMAGE, becomesNull: ['sunriseLocal'] },
  { path: ['daily', 'sunset', 0], damage: TEXT_DAMAGE, becomesNull: ['sunsetLocal'] },
  { path: ['daily', 'weather_code', 1], damage: NUMBER_DAMAGE, becomesNull: [] },
  { path: ['daily', 'uv_index_max', 1], damage: NUMBER_DAMAGE, becomesNull: [] },
  { path: ['daily', 'precipitation_probability_max', 2], damage: NUMBER_DAMAGE, becomesNull: [] },
  { path: ['daily'], damage: [MISSING, null, 'n/a'], becomesNull: ['forecastDateLocal', 'dailyHighC', 'dailyLowC', 'sunriseLocal', 'sunsetLocal'] },
];

function damaged(path: Array<string | number>, value: unknown): Json {
  const out = response();
  let node = out as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
  const last = path[path.length - 1];
  if (value === MISSING) delete node[last];
  else node[last] = value;
  return out;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The weather the browser ends up with when Open-Meteo sends `payload`. */
async function weatherFor(payload: Json, path: 'route' | 'direct') {
  let route: { status: number; body: string } | null = null;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('api.open-meteo.com')) return json(payload);
    if (url.startsWith('/api/weather') && route) return new Response(route.body, { status: route.status });
    throw new TypeError(`offline: ${url}`);
  });
  if (path === 'route') {
    const res = await getWeather(new Request('https://terra.local/api/weather?lat=48.9&lon=2.4'));
    route = { status: res.status, body: await res.text() };
  }
  const weather = await fetchSurfaceWeather(48.9, 2.4);
  vi.restoreAllMocks();
  return weather as Json | null;
}

const show = (value: unknown) => (value === undefined ? 'undefined' : JSON.stringify(value));

/** Every way `actual` holds something the complete response didn't say. */
function inventedValues(actual: unknown, complete: unknown, at: string): string[] {
  if (actual === null || actual === undefined) return [];
  if (Array.isArray(actual) && Array.isArray(complete)) {
    // Outlook days may be dropped, but each day left must be a day Open-Meteo sent.
    return actual.flatMap((day, i) => {
      const same = complete.find((c) => c && day && (c as Json).date === (day as Json).date);
      return same ? inventedValues(day, same, `${at}[${i}]`) : [`${at}[${i}] is ${show(day)}, a day the response did not have`];
    });
  }
  if (typeof actual === 'object' && actual && typeof complete === 'object' && complete) {
    return Object.keys(actual).flatMap((key) =>
      inventedValues((actual as Json)[key], (complete as Json)[key], at ? `${at}.${key}` : key),
    );
  }
  return actual === complete ? [] : [`${at} is ${show(actual)} instead of ${show(complete)} or null`];
}

describe('weather from a damaged Open-Meteo response', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T03:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reads the complete response the same way on both paths', async () => {
    const viaRoute = await weatherFor(response(), 'route');
    expect(viaRoute).toMatchObject({ temperatureC: 9.4, pressureHpa: 1008.6, observedTimeUtc: '2026-12-14T08:45:00.000Z' });
    expect(await weatherFor(response(), 'direct')).toEqual(viaRoute);
  });

  it('has no sunrise or sunset when Open-Meteo sends its 1970 placeholder for a polar day or night', async () => {
    const polar = response();
    (polar.daily as Json).sunrise = ['1970-01-01T00:00', '1970-01-01T00:00', '1970-01-01T00:00'];
    (polar.daily as Json).sunset = ['1970-01-01T00:00', '1970-01-01T00:00', '1970-01-01T00:00'];
    for (const path of ['route', 'direct'] as const) {
      expect(await weatherFor(polar, path), path).toMatchObject({
        forecastDateLocal: '2026-12-14',
        dailyHighC: 11,
        sunriseLocal: null,
        sunsetLocal: null,
      });
    }
  });

  it('has no sunrise or sunset for Open-Meteo midnight polar pairs or a 1969 epoch placeholder', async () => {
    const cases: Array<[string, string, string]> = [
      ['polar night (same midnight)', '2026-12-14T00:00', '2026-12-14T00:00'],
      ['polar day (consecutive midnights)', '2026-12-14T00:00', '2026-12-15T00:00'],
      ['west-of-Greenwich epoch placeholder', '1969-12-31T15:00', '1969-12-31T15:00'],
    ];
    for (const [label, sunrise, sunset] of cases) {
      const polar = response();
      (polar.daily as Json).sunrise = [sunrise, '2026-12-15T08:38', '2026-12-16T08:39'];
      (polar.daily as Json).sunset = [sunset, '2026-12-15T16:53', '2026-12-16T16:54'];
      for (const path of ['route', 'direct'] as const) {
        expect(await weatherFor(polar, path), `${label} (${path})`).toMatchObject({
          forecastDateLocal: '2026-12-14',
          dailyHighC: 11,
          sunriseLocal: null,
          sunsetLocal: null,
        });
      }
    }

    // Real near-midnight sunrises and sunsets near the polar circles stay intact.
    const grazing = response();
    (grazing.daily as Json).sunrise = ['2026-12-14T00:10', '2026-12-15T00:15', '2026-12-16T00:20'];
    (grazing.daily as Json).sunset = ['2026-12-14T23:47', '2026-12-15T23:40', '2026-12-16T23:35'];
    for (const path of ['route', 'direct'] as const) {
      expect(await weatherFor(grazing, path), `grazing (${path})`).toMatchObject({
        sunriseLocal: '2026-12-14T00:10',
        sunsetLocal: '2026-12-14T23:47',
      });
    }
  });

  for (const { path, damage, becomesNull } of FIELDS) {
    for (const value of damage) {
      const label = `${path.join('.')} ${value === MISSING ? 'missing' : `= ${show(value)}`}`;
      it(`turns only what it hides into null: ${label}`, async () => {
        const complete = await weatherFor(response(), 'direct');
        const viaRoute = await weatherFor(damaged(path, value), 'route');
        const direct = await weatherFor(damaged(path, value), 'direct');
        expect(direct, 'the route and the direct fallback disagree').toEqual(viaRoute);
        if (becomesNull === 'no weather') {
          expect(direct, 'without it there is no weather to show').toBeNull();
          return;
        }
        expect(inventedValues(direct, complete, ''), 'values the response did not contain').toEqual([]);
        for (const key of becomesNull) expect(direct?.[key], key).toBeNull();
      });
    }
  }
});
