/**
 * Event data the providers didn't send stays unknown. Each field of a USGS or NASA EONET answer is
 * damaged in several ways and sent down both paths the app uses: the /api/planetary-events route and
 * then the browser, and the browser's direct fallback to the providers. Damage may drop an event or
 * turn a value into null, and the two paths must agree.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getPlanetaryEvents } from '../../../api/planetary-events';
import { fetchLivePlanetaryEvents } from '@/services/planetaryEventsService';

vi.mock('@vercel/functions', () => ({ metric: vi.fn() }));

type Json = Record<string, unknown>;
type Answers = { usgs: Json; storms: Json; wildfires: Json };

const answers = (): Answers => ({
  usgs: {
    features: [
      {
        id: 'us7000abcd',
        properties: {
          mag: 5.8,
          place: '45 km E of Miyako, Japan',
          time: 1765900000000,
          tsunami: 1,
          url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000abcd',
        },
        geometry: { type: 'Point', coordinates: [142.4, 39.6, 32.8] },
      },
      {
        id: 'hv74512345',
        properties: { mag: 2.9, place: '8 km SW of Volcano, Hawaii', time: 1765890000000, tsunami: 0 },
        geometry: { type: 'Point', coordinates: [-155.3, 19.4, 1.2] },
      },
    ],
  },
  storms: {
    events: [
      {
        id: 'EONET_6789',
        title: 'Etna Volcano, Italy',
        categories: [{ id: 'volcanoes' }],
        sources: [{ url: 'https://volcano.si.edu/volcano.cfm?vn=211060' }],
        link: 'https://eonet.gsfc.nasa.gov/api/v3/events/EONET_6789',
        geometry: [{ date: '2026-12-13T12:00:00Z', type: 'Point', coordinates: [14.999, 37.751] }],
      },
    ],
  },
  wildfires: {
    events: [
      {
        id: 'EONET_7001',
        title: 'Canyon Fire, California',
        categories: [{ id: 'wildfires' }],
        sources: [{ url: 'https://inciweb.wildfire.gov/incident-information/cacnf-canyon' }],
        geometry: [
          {
            date: '2026-12-14T06:00:00Z',
            type: 'Polygon',
            coordinates: [[[-120, 38], [-118, 38], [-118, 40], [-120, 40], [-120, 38]]],
          },
        ],
      },
    ],
  },
});

const MISSING = Symbol('missing');
const NUMBER_DAMAGE = [MISSING, null, 'n/a', {}] as const;
const TEXT_DAMAGE = [MISSING, null, 42, {}] as const;
const QUAKE = ['usgs', 'features', 0] as const;
const VOLCANO = ['storms', 'events', 0] as const;

/**
 * Where a value sits, what damage it can take, and what it does to the result: the fields that must
 * become null, `dropped` for a value the event can't be placed without, or `no feed`.
 */
const FIELDS: Array<{ path: Array<string | number>; damage: readonly unknown[]; becomes: string[] | 'dropped' | 'no feed' }> = [
  { path: [...QUAKE, 'geometry', 'coordinates', 2], damage: NUMBER_DAMAGE, becomes: ['earthquakes[us7000abcd].depthKm'] },
  { path: [...QUAKE, 'geometry', 'coordinates', 0], damage: NUMBER_DAMAGE, becomes: 'dropped' },
  { path: [...QUAKE, 'geometry', 'coordinates', 1], damage: [...NUMBER_DAMAGE, 95], becomes: 'dropped' },
  { path: [...QUAKE, 'properties', 'mag'], damage: NUMBER_DAMAGE, becomes: 'dropped' },
  { path: [...QUAKE, 'properties', 'time'], damage: NUMBER_DAMAGE, becomes: 'dropped' },
  { path: [...QUAKE, 'properties', 'place'], damage: TEXT_DAMAGE, becomes: [] },
  { path: [...QUAKE, 'properties', 'tsunami'], damage: NUMBER_DAMAGE, becomes: [] },
  { path: [...QUAKE, 'properties', 'url'], damage: [...TEXT_DAMAGE, 'http://example.com/x', `https://e.gov/${'x'.repeat(300)}`], becomes: [] },
  { path: ['usgs', 'features'], damage: [MISSING, null, 'n/a'], becomes: 'no feed' },
  { path: [...VOLCANO, 'geometry', 0, 'date'], damage: [...TEXT_DAMAGE, 'soon'], becomes: ['naturalEvents[EONET_6789].dateIso'] },
  { path: [...VOLCANO, 'geometry', 0, 'coordinates', 0], damage: NUMBER_DAMAGE, becomes: 'dropped' },
  { path: [...VOLCANO, 'categories'], damage: [MISSING, null, [], [{ id: 'dustHaze' }]], becomes: 'dropped' },
  { path: [...VOLCANO, 'title'], damage: TEXT_DAMAGE, becomes: [] },
  { path: [...VOLCANO, 'sources'], damage: [MISSING, null, [{ url: 'javascript:alert(1)' }]], becomes: [] },
  { path: ['storms', 'events'], damage: [MISSING, null, 'n/a'], becomes: 'no feed' },
  { path: ['wildfires', 'events'], damage: [MISSING, null, 'n/a'], becomes: 'no feed' },
];

/** Labels and links that stand in for a missing one. They name no measurement, so they invent none. */
const STAND_INS: Record<string, unknown[]> = {
  place: ['Earthquake'],
  title: ['Active Natural Event'],
  tsunami: [false],
  url: ['https://earthquake.usgs.gov/'],
  sourceUrl: ['https://eonet.gsfc.nasa.gov/', 'https://eonet.gsfc.nasa.gov/api/v3/events/EONET_6789'],
};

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

/** The events the browser ends up with when the providers send `sent`. */
async function eventsFor(sent: Answers, path: 'route' | 'direct') {
  let route: { status: number; body: string } | null = null;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://earthquake.usgs.gov/')) return json(sent.usgs);
    if (url.includes('eonet.gsfc.nasa.gov') && url.includes('category=wildfires')) return json(sent.wildfires);
    if (url.includes('eonet.gsfc.nasa.gov')) return json(sent.storms);
    if (url === '/api/planetary-events' && route) return new Response(route.body, { status: route.status });
    throw new TypeError(`offline: ${url}`);
  });
  if (path === 'route') {
    const res = await getPlanetaryEvents(new Request('https://terra.local/api/planetary-events'));
    route = { status: res.status, body: await res.text() };
  }
  const events = await fetchLivePlanetaryEvents();
  vi.restoreAllMocks();
  return events as unknown as Record<'earthquakes' | 'naturalEvents', Json[] | null> | null;
}

const show = (value: unknown) => (value === undefined ? 'undefined' : JSON.stringify(value));

/** Every value in `actual` that the complete answers didn't say. */
function inventedValues(actual: Awaited<ReturnType<typeof eventsFor>>, complete: NonNullable<typeof actual>): string[] {
  return (['earthquakes', 'naturalEvents'] as const).flatMap((feed) =>
    (actual?.[feed] ?? []).flatMap((item) => {
      const same = complete[feed]?.find((c) => c.id === item.id);
      if (!same) return [`${feed} has ${show(item.id)}, an event the providers did not send`];
      return Object.keys(item)
        .filter((key) => item[key] !== null && item[key] !== same[key] && !STAND_INS[key]?.includes(item[key]))
        .map((key) => `${feed}[${show(item.id)}].${key} is ${show(item[key])} instead of ${show(same[key])} or null`);
    }),
  );
}

/** Reads `earthquakes[us7000abcd].depthKm` from the result. */
function at(result: Awaited<ReturnType<typeof eventsFor>>, field: string): unknown {
  const [, feed, id, key] = /^(\w+)\[(\w+)\]\.(\w+)$/.exec(field) ?? [];
  return result?.[feed as 'earthquakes']?.find((item) => item.id === id)?.[key];
}

describe('planetary events from damaged USGS and EONET answers', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T03:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reads the complete answers the same way on both paths', async () => {
    const viaRoute = await eventsFor(answers(), 'route');
    expect(viaRoute?.earthquakes?.[0]).toMatchObject({ id: 'us7000abcd', depthKm: 32.8, tsunami: true });
    expect(viaRoute?.naturalEvents?.map((ev) => ev.dateIso)).toEqual(['2026-12-13T12:00:00.000Z', '2026-12-14T06:00:00.000Z']);
    expect(await eventsFor(answers(), 'direct')).toEqual(viaRoute);
  });

  for (const { path, damage, becomes } of FIELDS) {
    for (const value of damage) {
      const label = `${path.join('.')} ${value === MISSING ? 'missing' : `= ${show(value).slice(0, 40)}`}`;
      it(`only drops or blanks what it hides: ${label}`, async () => {
        const complete = (await eventsFor(answers(), 'direct'))!;
        const viaRoute = await eventsFor(damaged(path, value), 'route');
        const direct = await eventsFor(damaged(path, value), 'direct');
        expect(direct, 'the route and the direct fallback disagree').toEqual(viaRoute);
        expect(inventedValues(direct, complete), 'values the providers did not send').toEqual([]);
        const feed = path[0] === 'usgs' ? 'earthquakes' : 'naturalEvents';
        if (becomes === 'no feed') {
          expect(direct?.[feed], 'a feed that could not be read is unknown, not empty').toBeNull();
        } else if (becomes === 'dropped') {
          expect(direct?.[feed]?.length, 'the event cannot be placed, so it is left out').toBe(complete[feed]!.length - 1);
        } else {
          expect(direct?.[feed]?.length).toBe(complete[feed]!.length);
          for (const field of becomes) expect(at(direct, field), field).toBeNull();
        }
      });
    }
  }

  it('keeps both a storm-query event and a wildfire that EONET sent without ids', async () => {
    const sent = answers();
    delete (sent.storms.events as Json[])[0].id;
    delete (sent.wildfires.events as Json[])[0].id;
    const viaRoute = await eventsFor(sent, 'route');
    const direct = await eventsFor(sent, 'direct');
    expect(direct, 'the route and the direct fallback disagree').toEqual(viaRoute);
    expect(direct?.naturalEvents?.map((ev) => ev.title)).toEqual(['Etna Volcano, Italy', 'Canyon Fire, California']);
    expect(new Set(direct?.naturalEvents?.map((ev) => ev.id)).size).toBe(2);
  });

  it('reads a zone-less EONET date as UTC wherever the server and the browser are', async () => {
    const sent = damaged([...VOLCANO, 'geometry', 0, 'date'], '2026-12-13T12:00:00');
    const zone = process.env.TZ;
    try {
      process.env.TZ = 'UTC';
      const viaRoute = await eventsFor(sent, 'route');
      process.env.TZ = 'Asia/Tokyo';
      const direct = await eventsFor(sent, 'direct');
      expect(at(viaRoute, 'naturalEvents[EONET_6789].dateIso')).toBe('2026-12-13T12:00:00.000Z');
      expect(direct).toEqual(viaRoute);
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('ranks zone-less EONET geometries in UTC even outside the UTC time zone', async () => {
    const west = damaged([...VOLCANO, 'geometry'], [
      { date: '2026-12-13T12:00:00', type: 'Point', coordinates: [10, 20] },
      { date: '2026-12-13T15:00:00Z', type: 'Point', coordinates: [14.999, 37.751] },
    ]);
    const east = damaged([...VOLCANO, 'geometry'], [
      { date: '2026-12-13T08:00:00Z', type: 'Point', coordinates: [10, 20] },
      { date: '2026-12-13T12:00:00', type: 'Point', coordinates: [14.999, 37.751] },
    ]);
    const zone = process.env.TZ;
    try {
      process.env.TZ = 'America/Los_Angeles';
      for (const path of ['route', 'direct'] as const) {
        const res = await eventsFor(west, path);
        expect(res?.naturalEvents?.[0], `LA (${path})`).toMatchObject({
          lon: 14.999,
          lat: 37.751,
          dateIso: '2026-12-13T15:00:00.000Z',
        });
      }
      process.env.TZ = 'Asia/Tokyo';
      for (const path of ['route', 'direct'] as const) {
        const res = await eventsFor(east, path);
        expect(res?.naturalEvents?.[0], `Tokyo (${path})`).toMatchObject({
          lon: 14.999,
          lat: 37.751,
          dateIso: '2026-12-13T12:00:00.000Z',
        });
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});
