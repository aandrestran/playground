/**
 * Satellite orbit records from CelesTrak ("GP data"), read by `api/orbits.ts` (server) and
 * `src/services/orbitService.ts` (browser), so the route and the direct fallback accept the same answers.
 * No runtime imports from `src/`.
 */
import { jsonNumber, normalizeUtcIso, record } from './json.js';

/** The satellites TERRA draws, by NORAD catalogue number: the ones in `src/data/satellites.ts`. */
export const ORBIT_NORAD_IDS: readonly number[] = [25544, 48274, 20580, 25994, 27424, 43013, 40697, 41866];

/**
 * How far ahead of now a record may be dated. One dated further ahead is a piece of a flight plan: it
 * describes the orbit on that day and can be thousands of kilometres off today.
 */
const MAX_AHEAD_MS = 86_400_000;

const ELEMENTS = [
  'MEAN_MOTION',
  'ECCENTRICITY',
  'INCLINATION',
  'RA_OF_ASC_NODE',
  'ARG_OF_PERICENTER',
  'MEAN_ANOMALY',
  'BSTAR',
  'MEAN_MOTION_DOT',
  'MEAN_MOTION_DDOT',
] as const;

/** One satellite's orbit at EPOCH, under CelesTrak's own names, which satellite.js reads as they are. */
export type OrbitRecord = {
  NORAD_CAT_ID: number;
  /** When these values were true, in UTC. */
  EPOCH: string;
} & Record<(typeof ELEMENTS)[number], number>;

/** CelesTrak updates a record every two hours at most, and asks not to be asked more often. */
export function celestrakOrbitUrl(noradId: number): string {
  return `https://celestrak.org/NORAD/elements/gp.php?CATNR=${noradId}&FORMAT=JSON`;
}

/** This satellite's record from CelesTrak's one-row list, or from the route, or null if it cannot place it today. */
export function parseOrbit(raw: unknown, noradId: number, nowMs: number): OrbitRecord | null {
  const row = record(Array.isArray(raw) ? raw[0] : raw);
  const epoch = normalizeUtcIso(row?.EPOCH, 0);
  if (!row || row.NORAD_CAT_ID !== noradId || epoch === null) return null;
  if (Date.parse(epoch) > nowMs + MAX_AHEAD_MS) return null;
  const orbit = { NORAD_CAT_ID: noradId, EPOCH: epoch } as OrbitRecord;
  for (const element of ELEMENTS) {
    const value = jsonNumber(row[element]);
    if (value === null) return null;
    orbit[element] = value;
  }
  return orbit;
}
