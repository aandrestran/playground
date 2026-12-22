/**
 * NOAA SWPC aurora (OVATION) and planetary Kp parsing, shared by `api/space-weather.ts` (server)
 * and `src/services/spaceWeatherService.ts` (browser), so the route and the direct fallback read
 * NOAA's answer the same way. No runtime imports from `src/`.
 *
 * A value NOAA did not send stays null, and nothing here reads the clock.
 */
import { normalizeUtcIso, optionalString, record, toFiniteNumber } from './json.js';

export const NOAA_OVATION_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
export const NOAA_KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';

/** What the route forwards from OVATION: the cells with aurora, and NOAA's times as sent (null when missing). */
export interface CompactOvation {
  'Observation Time': string | null;
  'Forecast Time': string | null;
  coordinates: [number, number, number][];
}

/** The newest planetary Kp reading. */
export interface KpReading {
  kpIndex: number;
  /** When NOAA took the reading; null when it sent no usable time tag. */
  timeTagIso: string | null;
}

/** An OVATION `[lon, lat, probability]` cell, or null when any of the three is not a number. */
export function ovationPoint(raw: unknown): [number, number, number] | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const lon = toFiniteNumber(raw[0]);
  const lat = toFiniteNumber(raw[1]);
  const prob = toFiniteNumber(raw[2]);
  return lon === null || lat === null || prob === null ? null : [lon, lat, prob];
}

/** OVATION's observation and forecast times as UTC ISO strings (NOAA reports UTC), or null. */
export function ovationTimes(raw: Record<string, unknown>): {
  observationTimeIso: string | null;
  forecastTimeIso: string | null;
} {
  return {
    observationTimeIso: normalizeUtcIso(raw['Observation Time'], 0),
    forecastTimeIso: normalizeUtcIso(raw['Forecast Time'], 0),
  };
}

/** The route's OVATION payload, or null if the answer has no coordinate list. */
export function compactOvation(raw: unknown): CompactOvation | null {
  const body = record(raw);
  if (!body || !Array.isArray(body.coordinates)) return null;
  const active: [number, number, number][] = [];
  for (const cell of body.coordinates) {
    const point = ovationPoint(cell);
    if (point && point[2] > 0) active.push([point[0], point[1], Math.round(point[2])]);
  }
  return {
    'Observation Time': optionalString(body['Observation Time']),
    'Forecast Time': optionalString(body['Forecast Time']),
    coordinates: active,
  };
}

/** A Kp index (0 to 9) from a number or numeric string, or null. */
function kpValue(raw: unknown): number | null {
  const kp = toFiniteNumber(raw);
  return kp !== null && kp >= 0 && kp <= 9 ? kp : null;
}

/** The newest row with a valid Kp: NOAA's object rows (`{ time_tag, Kp }`) or legacy `[time_tag, Kp, ...]` rows. */
function newestKpRow(rows: unknown): { row: unknown; kpIndex: number; timeTag: unknown } | null {
  if (!Array.isArray(rows)) return null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row: unknown = rows[i];
    const rec = record(row);
    if (rec) {
      const kpIndex = kpValue(rec.Kp) ?? kpValue(rec.kp) ?? kpValue(rec.kp_index);
      if (kpIndex !== null) return { row, kpIndex, timeTag: rec.time_tag };
    } else if (Array.isArray(row) && row.length >= 2) {
      const kpIndex = kpValue(row[1]);
      if (kpIndex !== null) return { row, kpIndex, timeTag: row[0] };
    }
  }
  return null;
}

/** The newest Kp row as NOAA sent it, in a one-row list: what the route forwards. Null without one. */
export function latestKpRows(raw: unknown): unknown[] | null {
  const newest = newestKpRow(raw);
  return newest ? [newest.row] : null;
}

/** The newest Kp reading in NOAA's Kp answer or in the route's one-row list, or null. */
export function readLatestKp(raw: unknown): KpReading | null {
  const newest = newestKpRow(raw);
  return newest ? { kpIndex: newest.kpIndex, timeTagIso: normalizeUtcIso(newest.timeTag, 0) } : null;
}
