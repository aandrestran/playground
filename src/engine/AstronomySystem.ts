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
  SiderealTime,
} from 'astronomy-engine';
import { normalizeLongitude, raDecToThree } from './math/geo';
import type { DaylightPhase } from '@/types/terra';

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
