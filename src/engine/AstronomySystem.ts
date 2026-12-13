import * as THREE from 'three';
import {
  Body,
  Equator,
  GeoMoon,
  Horizon,
  Illumination,
  MoonPhase,
  Observer,
  SiderealTime,
} from 'astronomy-engine';
import { normalizeLongitude, raDecToThree } from './math/geo';
import type { DaylightPhase } from '@/types/terra';

const AU_TO_KM = 149_597_870.7;
const GEOCENTRIC_OBSERVER = new Observer(0, 0, 0);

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

export function classifyDaylightPhase(solarAltitudeDeg: number): DaylightPhase {
  if (solarAltitudeDeg >= 6) return 'Daylight';
  if (solarAltitudeDeg >= -0.833) return 'Golden Hour';
  if (solarAltitudeDeg >= -6) return 'Civil Twilight';
  if (solarAltitudeDeg >= -12) return 'Nautical Twilight';
  if (solarAltitudeDeg >= -18) return 'Astronomical Twilight';
  return 'Night';
}

/**
 * Compute astronomically exact Sun, Moon, and Earth sidereal orientation for any UTC Date.
 */
export function computeAstronomyState(date: Date): AstronomyState {
  const gmstHours = SiderealTime(date);
  const gmstRad = THREE.MathUtils.degToRad(gmstHours * 15);

  const sunEq = Equator(Body.Sun, date, GEOCENTRIC_OBSERVER, true, true);
  const sunDirectionEq = raDecToThree(sunEq.ra, sunEq.dec, 1.0);
  const subsolarLat = sunEq.dec;
  const subsolarLon = normalizeLongitude((sunEq.ra - gmstHours) * 15);

  const moonEq = Equator(Body.Moon, date, GEOCENTRIC_OBSERVER, true, true);
  const moonDirectionEq = raDecToThree(moonEq.ra, moonEq.dec, 1.0);
  const moonVecAu = GeoMoon(date);
  const moonDistanceKm = Math.hypot(moonVecAu.x, moonVecAu.y, moonVecAu.z) * AU_TO_KM;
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
  const hor = Horizon(date, observer, equ.ra, equ.dec, 'normal');

  const subLon =
    subsolarLonDeg ??
    normalizeLongitude(
      (Equator(Body.Sun, date, GEOCENTRIC_OBSERVER, true, true).ra - SiderealTime(date)) * 15,
    );

  // Local solar time: 12:00 at subsolar longitude, +1h per 15° east
  const solarHours = (((12 + (lonDeg - subLon) / 15) % 24) + 24) % 24;
  const hh = Math.floor(solarHours);
  const mm = Math.floor((solarHours - hh) * 60);
  const localSolarTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} LST`;

  return {
    altitudeDeg: hor.altitude,
    azimuthDeg: hor.azimuth,
    localSolarTime,
    daylightPhase: classifyDaylightPhase(hor.altitude),
  };
}
