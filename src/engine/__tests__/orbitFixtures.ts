/**
 * CelesTrak's records of 31 December 2026, for tests that need a pass on a given day. The orbits in
 * src/data/satellites.ts are refreshed from time to time; these stay.
 */
import type { OrbitRecord } from '../../../api/_lib/orbitCore';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { satrecFromRecord } from '@/engine/orbit';
import type { SatellitePassSource } from '@/engine/satellitePasses';

export const ISS_RECORD: OrbitRecord = {
  NORAD_CAT_ID: 25544,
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
};

export const HUBBLE_RECORD: OrbitRecord = {
  NORAD_CAT_ID: 20580,
  EPOCH: '2026-12-31T19:35:49.576Z',
  MEAN_MOTION: 15.32735418,
  ECCENTRICITY: 0.0002113,
  INCLINATION: 28.4718,
  RA_OF_ASC_NODE: 167.7762,
  ARG_OF_PERICENTER: 171.9187,
  MEAN_ANOMALY: 188.1444,
  BSTAR: 0.0001526,
  MEAN_MOTION_DOT: 0.00005204,
  MEAN_MOTION_DDOT: 0,
};

/** What the place card predicts passes from, for a satellite on `record`. */
export function passSource(record: OrbitRecord): SatellitePassSource {
  const { noradId, name, shortName, regime, color } = TRACKED_SATELLITES.find(
    (satellite) => satellite.noradId === record.NORAD_CAT_ID,
  )!;
  return { noradId, name, shortName, regime, color, satrec: satrecFromRecord(record), tleEpochIso: record.EPOCH };
}
