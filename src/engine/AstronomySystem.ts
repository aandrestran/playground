import * as THREE from 'three';
import {
  Body,
  Equator,
  EquatorFromVector,
  GeoVector,
  Horizon,
  Illumination,
  MakeTime,
  MoonPhase,
  Observer,
  RotateVector,
  Rotation_EQJ_EQD,
  SearchHourAngle,
  SearchRiseSet,
  SiderealTime,
} from 'astronomy-engine';
import { normalizeLongitude, raDecToThree } from './math/geo';
import type { DaylightPhase, SolarRiseSetInfo } from '@/types/terra';

const AU_TO_KM = 149_597_870.7;

function computeGeocentricEqd(body: Body, date: Date): { ra: number; dec: number; distAu: number } {
  const astroTime = MakeTime(date);
  const vecEqj = GeoVector(body, astroTime, true);
  const rotEqjToEqd = Rotation_EQJ_EQD(astroTime);
  const vecEqd = RotateVector(rotEqjToEqd, vecEqj);
  const equ = EquatorFromVector(vecEqd);
  return { ra: equ.ra, dec: equ.dec, distAu: equ.dist };
}

export interface AstronomyState {
  gmstHours: number;
  gmstRad: number;
  sunDirectionEq: THREE.Vector3;
  subsolarLat: number;
  subsolarLon: number;
  sunDeclinationDeg: number;
  moonDirectionEq: THREE.Vector3;
  moonDistanceKm: number;
  moonPhaseFraction: number;
  moonPhaseAngleDeg: number;
  moonPhaseName: string;
}

export interface SurfaceSolarInfo {
  altitudeDeg: number;
  azimuthDeg: number;
  localSolarTime: string;
  daylightPhase: DaylightPhase;
}

export function getMoonPhaseName(phaseAngleDeg: number): string {
  const a = ((phaseAngleDeg % 360) + 360) % 360;
  if (a < 11.25 || a >= 348.75) return 'New Moon';
  if (a < 78.75) return 'Waxing Crescent';
  if (a < 101.25) return 'First Quarter';
  if (a < 168.75) return 'Waxing Gibbous';
  if (a < 191.25) return 'Full Moon';
  if (a < 258.75) return 'Waning Gibbous';
  if (a < 281.25) return 'Last Quarter';
  return 'Waning Crescent';
}

export function classifyDaylightPhase(geometricSolarAltitudeDeg: number): DaylightPhase {
  if (geometricSolarAltitudeDeg >= 6) return 'Daylight';
  if (geometricSolarAltitudeDeg >= -0.833) return 'Golden Hour';
  if (geometricSolarAltitudeDeg >= -6) return 'Civil Twilight';
  if (geometricSolarAltitudeDeg >= -12) return 'Nautical Twilight';
  if (geometricSolarAltitudeDeg >= -18) return 'Astronomical Twilight';
  return 'Night';
}

/**
 * Compute astronomically exact geocentric Sun, Moon, and Earth sidereal orientation for any UTC Date.
 */
export function computeAstronomyState(date: Date): AstronomyState {
  // Apparent sidereal time (GAST) matches apparent Equator-of-Date (EQD) coordinates
  const gmstHours = SiderealTime(date);
  const gmstRad = THREE.MathUtils.degToRad(gmstHours * 15);

  const sunEq = computeGeocentricEqd(Body.Sun, date);
  const sunDirectionEq = raDecToThree(sunEq.ra, sunEq.dec, 1.0);
  const subsolarLat = sunEq.dec;
  const subsolarLon = normalizeLongitude((sunEq.ra - gmstHours) * 15);

  const moonEq = computeGeocentricEqd(Body.Moon, date);
  const moonDirectionEq = raDecToThree(moonEq.ra, moonEq.dec, 1.0);
  const moonDistanceKm = moonEq.distAu * AU_TO_KM;
  const moonIllum = Illumination(Body.Moon, date);
  const moonPhaseAngleDeg = MoonPhase(date);

  return {
    gmstHours,
    gmstRad,
    sunDirectionEq,
    subsolarLat,
    subsolarLon,
    sunDeclinationDeg: sunEq.dec,
    moonDirectionEq,
    moonDistanceKm,
    moonPhaseFraction: moonIllum.phase_fraction,
    moonPhaseAngleDeg,
    moonPhaseName: getMoonPhaseName(moonPhaseAngleDeg),
  };
}

/**
 * Compute local solar altitude, azimuth, daylight phase, and apparent local solar time
 * at any surface coordinate on Earth.
 */
export function computeSurfaceSolarInfo(
  date: Date,
  latDeg: number,
  lonDeg: number,
  subsolarLonDeg?: number,
): SurfaceSolarInfo {
  const observer = new Observer(latDeg, lonDeg, 0);
  const equ = Equator(Body.Sun, date, observer, true, true);
  // Geometric altitude avoids double-counting refraction against -0.833° and twilight limits
  const geometricHor = Horizon(date, observer, equ.ra, equ.dec);
  const apparentHor = Horizon(date, observer, equ.ra, equ.dec, 'normal');

  const subLon =
    subsolarLonDeg ??
    normalizeLongitude((computeGeocentricEqd(Body.Sun, date).ra - SiderealTime(date)) * 15);

  // Local solar time: 12:00 at subsolar longitude, +1h per 15° east
  const solarHours = (((12 + (lonDeg - subLon) / 15) % 24) + 24) % 24;
  const hh = Math.floor(solarHours);
  const mm = Math.floor((solarHours - hh) * 60);
  const localSolarTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} LST`;

  return {
    altitudeDeg: apparentHor.altitude,
    azimuthDeg: apparentHor.azimuth,
    localSolarTime,
    daylightPhase: classifyDaylightPhase(geometricHor.altitude),
  };
}

// ---------------------------------------------------------------------------
// LOC-06: deterministic local-day ephemeris & geography helpers (pure)
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;
/** Refraction lift at the horizon: the Sun is up while its upper limb is above -34' (SearchRiseSet's model). */
const HORIZON_REFRACTION_DEG = 34 / 60;
const SUN_RADIUS_AU = 695_700 / AU_TO_KM;
const MAX_OBSERVER_LAT = 89.9999;

/** Finite coordinates with a latitude in [-90, 90]. Any finite longitude counts, since longitude wraps. */
function isEarthPosition(lat: number, lon: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90
  );
}

function geometricSunAltitudeDeg(date: Date, observer: Observer): number {
  const equ = Equator(Body.Sun, date, observer, true, true);
  return Horizon(date, observer, equ.ra, equ.dec).altitude;
}

/** Whether the Sun's upper limb is above the refracted horizon, by the same test SearchRiseSet solves for. */
function isSunUp(date: Date, observer: Observer): boolean {
  const equ = Equator(Body.Sun, date, observer, true, true);
  const semiDiameterDeg = THREE.MathUtils.radToDeg(Math.asin(SUN_RADIUS_AU / equ.dist));
  return Horizon(date, observer, equ.ra, equ.dec).altitude + semiDiameterDeg > -HORIZON_REFRACTION_DEG;
}

/** Geocentric unit direction to the Sun in Equator-of-Date (EQD) Three.js coordinates. */
export function computeSunDirectionEq(date: Date): THREE.Vector3 {
  const sunEq = computeGeocentricEqd(Body.Sun, date);
  return raDecToThree(sunEq.ra, sunEq.dec, 1.0);
}

/** Geometric altitude of the Sun's centre at a surface coordinate (degrees). */
export function computeGeometricSunAltitudeDeg(date: Date, latDeg: number, lonDeg: number): number {
  const clampedLat = Math.max(-MAX_OBSERVER_LAT, Math.min(MAX_OBSERVER_LAT, latDeg));
  return geometricSunAltitudeDeg(date, new Observer(clampedLat, normalizeLongitude(lonDeg), 0));
}

/**
 * UTC start (ms) of the local *mean solar* day containing `date` at longitude `lonDeg`
 * (local solar midnight = UTC midnight shifted by -lon/15 hours). Any instant within the same
 * local day maps to the same window, which makes rise/set results deterministic per place-day.
 */
export function getLocalSolarDayStartUtcMs(lonDeg: number, date: Date): number {
  const offsetMs = (normalizeLongitude(lonDeg) / 15) * MS_PER_HOUR;
  const localDayStart = Math.floor((date.getTime() + offsetMs) / MS_PER_DAY) * MS_PER_DAY;
  return localDayStart - offsetMs;
}

function collectEvents(
  observer: Observer,
  direction: 1 | -1,
  startMs: number,
  endMs: number,
): number[] {
  const out: number[] = [];
  let cursorMs = startMs;
  for (let i = 0; i < 4 && cursorMs < endMs; i++) {
    const limitDays = (endMs - cursorMs) / MS_PER_DAY;
    const ev = SearchRiseSet(Body.Sun, observer, direction, new Date(cursorMs), limitDays);
    if (!ev) break;
    const t = ev.date.getTime();
    if (!Number.isFinite(t) || t > endMs) break;
    out.push(t);
    cursorMs = t + 60_000;
  }
  return out;
}

/**
 * Sunrise, sunset, daylight duration, solar-noon altitude and Polar Day/Night classification for the
 * local solar day (windowed from local solar midnight) containing `date` at (`lat`, `lon`).
 * Returns `null` for non-finite / out-of-range coordinates or an invalid date.
 * - `sunriseUtcMs` / `sunsetUtcMs`: first rise / set inside the local day, or `null` if none occurs.
 * - `daylightMinutes`: total minutes the Sun is up within the local day (1440 polar day, 0 polar night).
 * - `solarNoonAltDeg`: geometric altitude of the Sun at upper transit (max altitude of the day).
 */
export function computeSolarRiseSet(
  lat: number,
  lon: number,
  date: Date = new Date(),
): SolarRiseSetInfo | null {
  if (!isEarthPosition(lat, lon)) return null;
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;

  try {
    const observer = new Observer(
      Math.max(-MAX_OBSERVER_LAT, Math.min(MAX_OBSERVER_LAT, lat)),
      normalizeLongitude(lon),
      0,
    );
    const startMs = getLocalSolarDayStartUtcMs(lon, date);
    const endMs = startMs + MS_PER_DAY;

    const noon = SearchHourAngle(Body.Sun, observer, 0, new Date(startMs), +1);
    const solarNoonAltDeg = geometricSunAltitudeDeg(noon.time.date, observer);

    const rises = collectEvents(observer, +1, startMs, endMs);
    const sets = collectEvents(observer, -1, startMs, endMs);

    if (rises.length === 0 && sets.length === 0) {
      // No horizon crossings: the Sun's up/down state is constant all day, so transit altitude decides.
      const polarDay = isSunUp(noon.time.date, observer);
      return {
        sunriseUtcMs: null,
        sunsetUtcMs: null,
        daylightMinutes: polarDay ? 24 * 60 : 0,
        solarNoonAltDeg,
        polarState: polarDay ? 'polar-day' : 'polar-night',
      };
    }

    const events = [
      ...rises.map((t) => ({ t, rise: true })),
      ...sets.map((t) => ({ t, rise: false })),
    ].sort((a, b) => a.t - b.t);
    // Crossings alternate, so the first one tells us the state at local midnight (a set ⇒ Sun was up).
    // This stays consistent with SearchRiseSet's own refraction/semi-diameter model.
    let up = !events[0].rise;
    let lastMs = startMs;
    let upMs = 0;
    for (const ev of events) {
      if (ev.rise && !up) {
        up = true;
        lastMs = ev.t;
      } else if (!ev.rise && up) {
        upMs += ev.t - lastMs;
        up = false;
      }
    }
    if (up) upMs += endMs - lastMs;

    return {
      sunriseUtcMs: rises[0] ?? null,
      sunsetUtcMs: sets[0] ?? null,
      daylightMinutes: Math.round(upMs / 60_000),
      solarNoonAltDeg,
      polarState: 'normal',
    };
  } catch {
    return null;
  }
}

export type ClimateBand = 'Polar' | 'Subpolar' | 'Temperate' | 'Subtropical' | 'Tropical';

/**
 * Coarse latitude-based climate/biome band (no altitude or continentality):
 * |lat| ≥ 66.56 Polar · ≥ 55 Subpolar · ≥ 35 Temperate · ≥ 23.44 Subtropical · else Tropical.
 * Returns `null` for non-finite or out-of-range latitude.
 */
export function getClimateBand(lat: number): ClimateBand | null {
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  const a = Math.abs(lat);
  if (a >= 66.56) return 'Polar';
  if (a >= 55) return 'Subpolar';
  if (a >= 35) return 'Temperate';
  if (a >= 23.44) return 'Subtropical';
  return 'Tropical';
}

/** Antipodal point (lat negated, lon shifted 180° and normalised to [-180, 180]); `null` if invalid. */
export function getAntipode(lat: number, lon: number): { lat: number; lon: number } | null {
  if (!isEarthPosition(lat, lon)) return null;
  return { lat: lat === 0 ? 0 : -lat, lon: normalizeLongitude(normalizeLongitude(lon) + 180) };
}
