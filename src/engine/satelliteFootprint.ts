import * as THREE from 'three';
import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  gstime,
  propagate,
  type SatRec,
} from 'satellite.js';
import { EARTH_RADIUS_KM, latLonToVector3 } from './math/geo';

/** Minimum elevation angle (degrees) for the inner clear-sky pass visibility ring (matches satellitePasses.ts). */
export const PASS_VISIBILITY_ELEVATION_DEG = 10;

export interface SatelliteFootprintMetrics {
  /** Geometric 0° horizon central angle in radians. */
  horizonAngleRad: number;
  /** Geometric 0° horizon ground radius along Earth's surface in km. */
  horizonRadiusKm: number;
  /** Clear-sky pass (10° elevation) central angle in radians. */
  passAngleRad: number;
  /** Clear-sky pass (10° elevation) ground radius along Earth's surface in km. */
  passRadiusKm: number;
  /** Percentage of Earth's total surface area inside the 0° horizon cap [0, 50). */
  earthCoveragePct: number;
}

export interface GroundTrackSample {
  lat: number;
  lon: number;
  offsetMin: number;
}

/**
 * Computes exact spherical-Earth visibility footprint geometry for a spacecraft at `altitudeKm`.
 * Uses the Law of Sines central angle: λ(ε) = arccos((R⊕ / (R⊕ + h)) · cos ε) - ε.
 */
export function computeSatelliteFootprint(altitudeKm: number): SatelliteFootprintMetrics {
  const safeAltKm = Number.isFinite(altitudeKm) ? Math.max(1, altitudeKm) : 420;
  const ratio = EARTH_RADIUS_KM / (EARTH_RADIUS_KM + safeAltKm);
  const cosHorizon = THREE.MathUtils.clamp(ratio, 0, 1);
  const horizonAngleRad = Math.acos(cosHorizon);
  const horizonRadiusKm = EARTH_RADIUS_KM * horizonAngleRad;

  const passElRad = THREE.MathUtils.degToRad(PASS_VISIBILITY_ELEVATION_DEG);
  const passAngleRad = Math.max(
    0,
    Math.acos(THREE.MathUtils.clamp(cosHorizon * Math.cos(passElRad), 0, 1)) - passElRad,
  );
  const passRadiusKm = EARTH_RADIUS_KM * passAngleRad;

  // Spherical cap area / total sphere area = (1 - cos(λ)) / 2
  const earthCoveragePct = ((1 - cosHorizon) * 0.5) * 100;

  return {
    horizonAngleRad,
    horizonRadiusKm,
    passAngleRad,
    passRadiusKm,
    earthCoveragePct,
  };
}

/**
 * Samples an Earth-fixed (rotating-frame) sub-satellite ground track polyline over
 * `[startOffsetMin, endOffsetMin]` minutes relative to `centerDate`.
 * Returned `points` lie in Earth-fixed local coordinates (rotate parent by GMST to align with EQD).
 */
export function computeGroundTrackPoints(
  satrec: SatRec,
  centerDate: Date,
  startOffsetMin: number,
  endOffsetMin: number,
  steps: number,
  radius = 1.0055,
): { points: THREE.Vector3[]; samples: GroundTrackSample[] } {
  const safeSteps = Math.max(1, Math.round(steps));
  const baseMs = centerDate.getTime();
  const points: THREE.Vector3[] = [];
  const samples: GroundTrackSample[] = [];
  if (!Number.isFinite(baseMs)) return { points, samples };

  for (let i = 0; i <= safeSteps; i++) {
    const frac = i / safeSteps;
    const offsetMin = startOffsetMin + (endOffsetMin - startOffsetMin) * frac;
    const sampleDate = new Date(baseMs + offsetMin * 60_000);
    const pv = propagate(satrec, sampleDate);
    if (
      !pv ||
      !pv.position ||
      !Number.isFinite(pv.position.x) ||
      !Number.isFinite(pv.position.y) ||
      !Number.isFinite(pv.position.z)
    ) {
      continue;
    }
    const gd = eciToGeodetic(pv.position, gstime(sampleDate));
    const lat = degreesLat(gd.latitude);
    const lon = degreesLong(gd.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    samples.push({ lat, lon, offsetMin });
    points.push(latLonToVector3(lat, lon, radius));
  }

  return { points, samples };
}
