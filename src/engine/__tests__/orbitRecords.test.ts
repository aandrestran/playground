/**
 * Satellite orbit records from CelesTrak: which ones are accepted (api/_lib/orbitCore.ts), what the cached route
 * makes of a slow or failing provider (api/orbits.ts) and where the browser turns next (src/services/orbitService.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { metric } from '@vercel/functions';
import { ORBIT_NORAD_IDS, celestrakOrbitUrl, parseOrbit, type OrbitRecord } from '../../../api/_lib/orbitCore';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { fetchLiveOrbits } from '@/services/orbitService';

vi.mock('@vercel/functions', () => ({ metric: vi.fn() }));

const NOW_MS = Date.parse('2027-01-01T02:00:00Z');
const ISS = 25544;

/** CelesTrak's answer for the ISS on 1 January 2027: one row, its date without a zone. */
const CELESTRAK_ISS = [
  {
    OBJECT_NAME: 'ISS (ZARYA)',
    OBJECT_ID: '1998-067A',
    EPOCH: '2026-12-31T12:07:17.243616',
    MEAN_MOTION: 15.50080265,
    ECCENTRICITY: 0.0006375,
    INCLINATION: 51.6328,
    RA_OF_ASC_NODE: 43.4281,
    ARG_OF_PERICENTER: 187.5296,
    MEAN_ANOMALY: 172.5598,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: ISS,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 60234,
    BSTAR: 0.00014311,
    MEAN_MOTION_DOT: 0.00007745,
    MEAN_MOTION_DDOT: 0,
  },
];

/** CelesTrak's answer for any tracked satellite, dated `epoch`. */
const answerFor = (noradId: number, epoch = '2026-12-31T12:00:00') => [
  { ...CELESTRAK_ISS[0], NORAD_CAT_ID: noradId, EPOCH: epoch },
];
const noradIdIn = (url: string) => Number(new URL(url, 'https://terra.local').searchParams.get('CATNR'));

/** The route as a new server starts it: it remembers CelesTrak's answers from one request to the next. */
async function startRoute(): Promise<() => Promise<Response>> {
  vi.resetModules();
  const { GET } = await import('../../../api/orbits');
  return GET;
}

/** Stubs fetch with `answer(url)`, which returns a body, or null for a failure. Collects the URLs asked for. */
function stubFetch(answer: (url: string) => unknown): string[] {
  const urls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    const body = answer(url);
    return body === null ? new Response('down', { status: 503 }) : Response.json(body);
  });
  return urls;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW_MS, toFake: ['Date'] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.mocked(metric).mockClear();
});

describe('reading an orbit record', () => {
  it('takes CelesTrak’s record as it is, with its date marked as UTC', () => {
    expect(parseOrbit(CELESTRAK_ISS, ISS, NOW_MS)).toEqual({
      NORAD_CAT_ID: ISS,
      EPOCH: '2026-12-31T12:07:17.243Z',
      MEAN_MOTION: 15.50080265,
      ECCENTRICITY: 0.0006375,
      INCLINATION: 51.6328,
      RA_OF_ASC_NODE: 43.4281,
      ARG_OF_PERICENTER: 187.5296,
      MEAN_ANOMALY: 172.5598,
      BSTAR: 0.00014311,
      MEAN_MOTION_DOT: 0.00007745,
      MEAN_MOTION_DDOT: 0,
    });
    // What the route passes on reads the same again in the browser.
    const once = parseOrbit(CELESTRAK_ISS, ISS, NOW_MS);
    expect(parseOrbit(once, ISS, NOW_MS)).toEqual(once);
  });

  it('refuses a record dated ahead, such as the last piece of a two-week flight plan', () => {
    // On 1 January 2027 the former provider sent the ISS record of 12 January, which drew the station 5,700 km away.
    expect(parseOrbit(answerFor(ISS, '2027-01-12T06:03:00'), ISS, NOW_MS)).toBeNull();
    expect(parseOrbit(answerFor(ISS, '2027-01-02T03:00:00'), ISS, NOW_MS)).toBeNull();
    // A measured orbit is often dated at the next equator crossing, a little ahead of now.
    expect(parseOrbit(answerFor(ISS, '2027-01-01T03:30:00'), ISS, NOW_MS)).not.toBeNull();
  });

  it('refuses another satellite’s record, one with a value missing, and an answer that is no record', () => {
    expect(parseOrbit(CELESTRAK_ISS, 48274, NOW_MS)).toBeNull();
    for (const key of ['EPOCH', 'MEAN_MOTION', 'MEAN_ANOMALY', 'BSTAR']) {
      expect(parseOrbit([{ ...CELESTRAK_ISS[0], [key]: undefined }], ISS, NOW_MS), key).toBeNull();
      expect(parseOrbit([{ ...CELESTRAK_ISS[0], [key]: 'n/a' }], ISS, NOW_MS), key).toBeNull();
    }
    for (const raw of [null, undefined, [], {}, 'No GP data found']) expect(parseOrbit(raw, ISS, NOW_MS)).toBeNull();
  });

  it('covers exactly the satellites TERRA draws', () => {
    expect([...ORBIT_NORAD_IDS].sort()).toEqual(TRACKED_SATELLITES.map((sat) => sat.noradId).sort());
    for (const { noradId, savedOrbit } of TRACKED_SATELLITES) {
      const onItsDate = Date.parse(savedOrbit.EPOCH);
      expect(parseOrbit(savedOrbit, noradId, onItsDate), `saved orbit of ${noradId}`).toEqual(savedOrbit);
    }
  });

  it('asks CelesTrak for JSON, which its answers are read as', () => {
    expect(celestrakOrbitUrl(ISS)).toBe('https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=JSON');
  });
});

describe('/api/orbits', () => {
  it('asks CelesTrak once for each satellite, however many visitors ask at once', async () => {
    const urls = stubFetch((url) => answerFor(noradIdIn(url)));
    const getOrbits = await startRoute();
    const [first, second] = await Promise.all([getOrbits(), getOrbits()]);
    expect([...urls].sort()).toEqual(ORBIT_NORAD_IDS.map(celestrakOrbitUrl).sort());
    for (const res of [first, second]) {
      expect(res.status).toBe(200);
      const body = (await res.json()) as { orbits: OrbitRecord[]; fetchedAtIso: string };
      expect(body.orbits.map((orbit) => orbit.NORAD_CAT_ID)).toEqual([...ORBIT_NORAD_IDS]);
      expect(body.fetchedAtIso).toBe('2027-01-01T02:00:00.000Z');
    }
    expect(metric).toHaveBeenCalledWith('orbits.fetch', 1, { outcome: 'success' });
  });

  it('leaves out a satellite it cannot place today and keeps the rest', async () => {
    stubFetch((url) => {
      const id = noradIdIn(url);
      if (id === 48274) return null;
      return answerFor(id, id === ISS ? '2027-01-12T06:03:00' : undefined);
    });
    const getOrbits = await startRoute();
    const res = await getOrbits();
    expect(res.status).toBe(200);
    const { orbits } = (await res.json()) as { orbits: OrbitRecord[] };
    expect(orbits.map((orbit) => orbit.NORAD_CAT_ID)).toEqual(ORBIT_NORAD_IDS.filter((id) => id !== ISS && id !== 48274));
    expect(metric).toHaveBeenCalledWith('orbits.fetch', 1, { outcome: 'partial' });
  });

  it('leaves CelesTrak alone for two hours after an answer and 15 minutes after an error', async () => {
    let failing = [48274];
    const urls = stubFetch((url) => (failing.includes(noradIdIn(url)) ? null : answerFor(noradIdIn(url))));
    const getOrbits = await startRoute();
    /** The satellites the route asks CelesTrak for, and how many it then has, `minutes` after the start. */
    const at = async (minutes: number): Promise<[asked: number[], has: number]> => {
      vi.setSystemTime(NOW_MS + minutes * 60_000);
      urls.length = 0;
      const { orbits } = (await (await getOrbits()).json()) as { orbits: OrbitRecord[] };
      return [urls.map(noradIdIn), orbits.length];
    };
    expect(await at(0)).toEqual([[...ORBIT_NORAD_IDS], 7]);
    expect(await at(14)).toEqual([[], 7]);
    failing = [];
    expect(await at(16)).toEqual([[48274], 8]);
    expect(await at(119)).toEqual([[], 8]);
    // While CelesTrak is down, the last good records still place the satellites.
    failing = [...ORBIT_NORAD_IDS];
    expect(await at(121)).toEqual([ORBIT_NORAD_IDS.filter((id) => id !== 48274), 8]);
  });
});

describe('fetching live orbits in the browser', () => {
  /** What the app is handed, call by call, as satellite numbers. */
  async function handedOver(): Promise<number[][]> {
    const calls: number[][] = [];
    await fetchLiveOrbits((orbits) => calls.push(orbits.map((orbit) => orbit.NORAD_CAT_ID)));
    return calls;
  }

  it('uses the route alone when it has every satellite', async () => {
    const urls = stubFetch(() => ({ orbits: ORBIT_NORAD_IDS.flatMap((id) => answerFor(id)) }));
    expect(await handedOver()).toEqual([[...ORBIT_NORAD_IDS]]);
    expect(urls).toEqual(['/api/orbits']);
  });

  it('hands over what the route has first, then asks CelesTrak only for the rest', async () => {
    const rest = ORBIT_NORAD_IDS.filter((id) => id !== ISS && id !== 25994);
    const urls = stubFetch((url) => {
      // The route sends no record for Terra, and for the ISS one dated ahead.
      if (url === '/api/orbits') return { orbits: [...rest.flatMap((id) => answerFor(id)), ...answerFor(ISS, '2027-01-12T06:03:00')] };
      return answerFor(noradIdIn(url));
    });
    expect(await handedOver()).toEqual([rest, [ISS, 25994]]);
    expect(urls).toEqual(['/api/orbits', celestrakOrbitUrl(ISS), celestrakOrbitUrl(25994)]);
  });

  it('goes by the server’s clock when the visitor’s runs days slow', async () => {
    const urls = stubFetch(() => ({
      orbits: ORBIT_NORAD_IDS.flatMap((id) => answerFor(id)),
      fetchedAtIso: new Date(NOW_MS).toISOString(),
    }));
    vi.setSystemTime(NOW_MS - 3 * 86_400_000);
    expect(await handedOver()).toEqual([[...ORBIT_NORAD_IDS]]);
    expect(urls).toEqual(['/api/orbits']);
  });

  it('goes to CelesTrak for all of them when the route fails, and hands over none when that fails too', async () => {
    stubFetch((url) => (url === '/api/orbits' ? null : answerFor(noradIdIn(url))));
    expect(await handedOver()).toEqual([[], [...ORBIT_NORAD_IDS]]);
    vi.restoreAllMocks();
    stubFetch(() => null);
    expect(await handedOver()).toEqual([[], []]);
  });
});
