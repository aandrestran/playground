import { jday, json2satrec, sgp4, type PositionAndVelocity, type SatRec } from 'satellite.js';
import type { OrbitRecord } from '../../api/_lib/orbitCore.js';

const MIN_PER_DAY = 1440;
const MS_PER_DAY = 86_400_000;

/**
 * Days either side of its own date for which an orbit record still times a satellite closely. Checked
 * against NASA's published ISS trajectory of January 2027: 1.5 s off on the first day, 31 s after ten.
 */
export const ORBIT_REACH_DAYS = 10;

/** One satellite's orbit, ready to propagate. */
export interface Orbit {
  /** The record as it was fitted, for dates within its reach. */
  readonly near: SatRec;
  /**
   * The same orbit without drag, for dates beyond it. Drag fitted over a few days brings a satellite down
   * within months, or lifts it away when time runs back, while the real one is boosted to stay at its height.
   */
  readonly far: SatRec;
}

export function orbitFromRecord(record: OrbitRecord): Orbit {
  // satellite.js asks for these three but does not use them.
  const named = { OBJECT_NAME: '', OBJECT_ID: '', ELEMENT_SET_NO: 0, ...record };
  return { near: json2satrec(named), far: json2satrec({ ...named, BSTAR: 0 }) };
}

/** Where the satellite is `minutes` after its record's own date, or null when the model has no answer. */
export function propagateMinutes(orbit: Orbit, minutes: number): PositionAndVelocity | null {
  return sgp4(Math.abs(minutes) <= ORBIT_REACH_DAYS * MIN_PER_DAY ? orbit.near : orbit.far, minutes);
}

/** Where the satellite is at `date`, or null when the model has no answer. */
export function propagateOrbit(orbit: Orbit, date: Date): PositionAndVelocity | null {
  return propagateMinutes(orbit, (jday(date) - orbit.near.jdsatepoch) * MIN_PER_DAY);
}

/** Whether a time is too far from a record's date to say where along its orbit the satellite is. */
export function isBeyondOrbitReach(timeMs: number, epochIso: string): boolean {
  return Math.abs(timeMs - Date.parse(epochIso)) > ORBIT_REACH_DAYS * MS_PER_DAY;
}
