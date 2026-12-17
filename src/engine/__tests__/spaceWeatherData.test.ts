/**
 * Space weather NOAA didn't send stays unknown. Each field of NOAA's OVATION and Kp answers is
 * damaged in several ways and sent down both paths the app uses: the /api/space-weather route and
 * then the browser, and the browser's direct fallback to NOAA. The two paths must agree, and damage
 * may only blank a value, drop a cell, or fall back to an earlier reading NOAA did send.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getSpaceWeather } from '../../../api/space-weather';
import { fetchLiveSpaceWeather } from '@/services/spaceWeatherService';

vi.mock('@vercel/functions', () => ({ metric: vi.fn() }));

type Answers = { ovation: Record<string, unknown>; kp: unknown[] };

const answers = (): Answers => ({
  ovation: {
    'Observation Time': '2026-12-17T03:05:00Z',
    'Forecast Time': '2026-12-17T03:40:00Z',
    coordinates: [
      [0, 65, 30],
      [10, 66, 55],
      [200, -70, 12],
      [5, 0, 0],
    ],
  },
  kp: [
    { time_tag: '2026-12-17T00:00:00', Kp: 3.33 },
    { time_tag: '2026-12-17T03:00:00', Kp: 4.67 },
  ],
});

type Summary = {
  ovation: { observationTimeIso: unknown; forecastTimeIso: unknown; maxProb: number; northPeak: unknown; southPeak: unknown } | null;
  kp: { kpIndex: number; timeTagIso: unknown } | null;
};

const MISSING = Symbol('missing');
const TEXT_DAMAGE = [MISSING, null, 42, {}, 'soon'] as const;

/** Where a value sits, what damage it can take, and what that may do to the complete result. */
const FIELDS: Array<{ path: Array<string | number>; damage: readonly unknown[]; then: (s: Summary) => void }> = [
  { path: ['ovation', 'Observation Time'], damage: TEXT_DAMAGE, then: (s) => void (s.ovation!.observationTimeIso = null) },
  { path: ['ovation', 'Forecast Time'], damage: TEXT_DAMAGE, then: (s) => void (s.ovation!.forecastTimeIso = null) },
  {
    // The 55% cell can't be placed without its longitude, so the 30% cell is the peak.
    path: ['ovation', 'coordinates', 1, 0],
    damage: [MISSING, null, 'n/a', {}, '', true],
    then: (s) => void Object.assign(s.ovation!, { maxProb: 30, northPeak: { lat: 65, lon: 0, prob: 30 } }),
  },
  { path: ['ovation', 'coordinates'], damage: [MISSING, null, 'n/a'], then: (s) => void (s.ovation = null) },
  { path: ['kp', 1, 'time_tag'], damage: TEXT_DAMAGE, then: (s) => void (s.kp!.timeTagIso = null) },
  {
    // Without a usable Kp the newest reading is the earlier one, with its own time.
    path: ['kp', 1, 'Kp'],
    damage: [MISSING, null, '', 'n/a', 99, -1],
    then: (s) => void (s.kp = { kpIndex: 3.33, timeTagIso: '2026-12-17T00:00:00.000Z' }),
  },
  { path: ['kp'], damage: [MISSING, null, 'n/a', []], then: (s) => void (s.kp = null) },
];

function damaged(path: Array<string | number>, value: unknown): Answers {
  const out = answers();
  let node = out as unknown as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
  const last = path[path.length - 1];
  if (value === MISSING) delete node[last];
  else node[last] = value;
  return out;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The space weather the browser ends up with when NOAA sends `sent`. */
async function spaceWeatherFor(sent: Answers, path: 'route' | 'direct') {
  let route: { status: number; body: string } | null = null;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('ovation_aurora_latest')) return json(sent.ovation);
    if (url.includes('noaa-planetary-k-index')) return json(sent.kp);
    if (url === '/api/space-weather' && route) return new Response(route.body, { status: route.status });
    throw new TypeError(`offline: ${url}`);
  });
  if (path === 'route') {
    const res = await getSpaceWeather(new Request('https://terra.local/api/space-weather'));
    route = { status: res.status, body: await res.text() };
  }
  const data = await fetchLiveSpaceWeather();
  vi.restoreAllMocks();
  return data;
}

function summary(data: Awaited<ReturnType<typeof spaceWeatherFor>>): Summary {
  const o = data?.ovation;
  return {
    ovation: o
      ? { observationTimeIso: o.observationTimeIso, forecastTimeIso: o.forecastTimeIso, maxProb: o.maxProb, northPeak: o.northPeak, southPeak: o.southPeak }
      : null,
    kp: data?.kp ? { kpIndex: data.kp.kpIndex, timeTagIso: data.kp.timeTagIso } : null,
  };
}

const show = (value: unknown) => (value === MISSING ? 'missing' : `= ${JSON.stringify(value)}`);

describe('space weather from damaged NOAA answers', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T03:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reads the complete answers the same way on both paths', async () => {
    const viaRoute = await spaceWeatherFor(answers(), 'route');
    expect(summary(viaRoute)).toEqual({
      ovation: {
        observationTimeIso: '2026-12-17T03:05:00.000Z',
        forecastTimeIso: '2026-12-17T03:40:00.000Z',
        maxProb: 55,
        northPeak: { lat: 66, lon: 10, prob: 55 },
        southPeak: { lat: -70, lon: -160, prob: 12 },
      },
      kp: { kpIndex: 4.67, timeTagIso: '2026-12-17T03:00:00.000Z' },
    });
    const direct = await spaceWeatherFor(answers(), 'direct');
    expect(summary(direct)).toEqual(summary(viaRoute));
    expect(direct?.ovation?.rawGrid).toEqual(viaRoute?.ovation?.rawGrid);
  });

  for (const { path, damage, then } of FIELDS) {
    for (const value of damage) {
      it(`only blanks, drops or falls back: ${path.join('.')} ${show(value)}`, async () => {
        const expected = summary(await spaceWeatherFor(answers(), 'direct'));
        then(expected);
        const viaRoute = await spaceWeatherFor(damaged(path, value), 'route');
        const direct = await spaceWeatherFor(damaged(path, value), 'direct');
        expect(summary(direct), 'the route and the direct fallback disagree').toEqual(summary(viaRoute));
        expect(direct?.ovation?.rawGrid, 'the aurora grids differ').toEqual(viaRoute?.ovation?.rawGrid);
        expect(summary(direct)).toEqual(expected);
      });
    }
  }
});
