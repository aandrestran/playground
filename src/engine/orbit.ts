import { json2satrec, type SatRec } from 'satellite.js';
import type { OrbitRecord } from '../../api/_lib/orbitCore.js';

const MS_PER_DAY = 86_400_000;

/**
 * Days either side of its own date for which an orbit record still times a satellite well. In January 2027 the
 * ISS was 2 s off NASA's published trajectory after a week and 10 s after ten days, and Tiangong 16 s off its
 * own after six days.
 */
export const ORBIT_REACH_DAYS = 10;

/**
 * An orbit record, ready to propagate, without its drag. Drag fitted over a day or two can be far off: CelesTrak's
 * record of Tiangong of 31 December 2026 has it 36 times too strong, which runs the station half an hour ahead
 * within ten days and out of orbit within two months. The stations are boosted to stay at their height, and the
 * other satellites sink too slowly for it to matter within the reach of a record.
 */
export function satrecFromRecord(record: OrbitRecord): SatRec {
  // satellite.js asks for the first three but does not use them.
  return json2satrec({ OBJECT_NAME: '', OBJECT_ID: '', ELEMENT_SET_NO: 0, ...record, BSTAR: 0 });
}

/** Whether a time is too far from a record's date to say where along its orbit the satellite is. */
export function isBeyondOrbitReach(timeMs: number, epochIso: string): boolean {
  return Math.abs(timeMs - Date.parse(epochIso)) > ORBIT_REACH_DAYS * MS_PER_DAY;
}
