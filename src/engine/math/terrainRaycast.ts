import * as THREE from 'three';
import { vector3ToLatLon } from './geo';

export interface DisplacedSurfaceHit {
  pointLocal: THREE.Vector3;
  distance: number;
  lat: number;
  lon: number;
}

/**
 * Analytic ray-sphere intersection returning [tNear, tFar] along the forward ray,
 * or null if the ray misses the sphere completely (or lies entirely behind the origin).
 */
function intersectSphereRange(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  radius: number,
): [number, number] | null {
  const b = origin.dot(dir);
  const c = origin.lengthSq() - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  const tNear = -b - sqrtDisc;
  const tFar = -b + sqrtDisc;
  if (tFar < 0) return null;
  return [tNear, tFar];
}

/**
 * Computes exact surface intersection against Earth's displaced elevation heightfield in Earth-local space.
 * Matches earth.vert.glsl radial displacement: R(lat, lon) = 1.0 + sampleShapedLandHeight(lat, lon) * displacementScale.
 * Supports oblique mountain clicks AND raised peaks extending beyond the unit sphere silhouette.
 */
export function intersectDisplacedEarth(
  rayOriginLocal: THREE.Vector3,
  rayDirLocal: THREE.Vector3,
  sampleShapedLandHeight: (latDeg: number, lonDeg: number) => number,
  terrainRelief: boolean,
  displacementScale: number,
): DisplacedSurfaceHit | null {
  const dir = rayDirLocal.clone().normalize();
  const effectiveDisp = terrainRelief && displacementScale > 0 ? displacementScale : 0;

  if (effectiveDisp <= 1e-6) {
    const unitRange = intersectSphereRange(rayOriginLocal, dir, 1.0);
    if (!unitRange) return null;
    const t = unitRange[0] >= 0 ? unitRange[0] : unitRange[1];
    if (t < 0) return null;
    const pointLocal = rayOriginLocal.clone().addScaledVector(dir, t);
    const { lat, lon } = vector3ToLatLon(pointLocal);
    return { pointLocal, distance: t, lat, lon };
  }

  const maxRadius = 1.0 + effectiveDisp;
  const outerRange = intersectSphereRange(rayOriginLocal, dir, maxRadius);
  if (!outerRange) return null;

  const innerRange = intersectSphereRange(rayOriginLocal, dir, 1.0);
  const tInnerNear = innerRange && innerRange[0] >= 0 ? innerRange[0] : Infinity;

  const tStart = Math.max(0, outerRange[0]);
  const tEnd = Math.min(outerRange[1], tInnerNear);
  if (tEnd < tStart) {
    if (Number.isFinite(tInnerNear)) {
      const pointLocal = rayOriginLocal.clone().addScaledVector(dir, tInnerNear);
      const { lat, lon } = vector3ToLatLon(pointLocal);
      return { pointLocal, distance: tInnerNear, lat, lon };
    }
    return null;
  }

  const probe = new THREE.Vector3();
  const signedAltitude = (t: number): number => {
    probe.copy(rayOriginLocal).addScaledVector(dir, t);
    const r = probe.length();
    const { lat, lon } = vector3ToLatLon(probe);
    const surfR = 1.0 + sampleShapedLandHeight(lat, lon) * effectiveDisp;
    return r - surfR;
  };

  const startAlt = signedAltitude(tStart);
  if (Math.abs(startAlt) <= 1e-6) {
    const pointLocal = rayOriginLocal.clone().addScaledVector(dir, tStart);
    const { lat, lon } = vector3ToLatLon(pointLocal);
    return { pointLocal, distance: tStart, lat, lon };
  }

  // If origin lies strictly beneath displaced terrain, search outward to outerRange[1] for surface exit
  if (startAlt < -1e-6) {
    const exitEnd = outerRange[1];
    const exitSteps = 160;
    const exitDt = (exitEnd - tStart) / exitSteps;
    let tPrev = tStart;
    for (let i = 1; i <= exitSteps; i++) {
      const tCurr = i === exitSteps ? exitEnd : tStart + exitDt * i;
      if (signedAltitude(tCurr) >= 0) {
        let lo = tPrev;
        let hi = tCurr;
        for (let iter = 0; iter < 14; iter++) {
          const mid = (lo + hi) * 0.5;
          if (signedAltitude(mid) >= 0) hi = mid;
          else lo = mid;
        }
        const tHit = (lo + hi) * 0.5;
        const pointLocal = rayOriginLocal.clone().addScaledVector(dir, tHit);
        const { lat, lon } = vector3ToLatLon(pointLocal);
        return { pointLocal, distance: tHit, lat, lon };
      }
      tPrev = tCurr;
    }
    return null;
  }

  const steps = 192;
  const dt = (tEnd - tStart) / steps;
  let tPrev = tStart;

  for (let i = 1; i <= steps; i++) {
    const tCurr = i === steps ? tEnd : tStart + dt * i;
    if (signedAltitude(tCurr) <= 0) {
      // Bisection refinement converges to < 1e-6 Earth radii (~6 meters)
      let lo = tPrev;
      let hi = tCurr;
      for (let iter = 0; iter < 14; iter++) {
        const mid = (lo + hi) * 0.5;
        if (signedAltitude(mid) <= 0) hi = mid;
        else lo = mid;
      }
      const tHit = (lo + hi) * 0.5;
      const pointLocal = rayOriginLocal.clone().addScaledVector(dir, tHit);
      const { lat, lon } = vector3ToLatLon(pointLocal);
      return { pointLocal, distance: tHit, lat, lon };
    }
    tPrev = tCurr;
  }

  // No raised mountain peak was struck above R=1.0; fall back to ocean/base sphere if hit
  if (Number.isFinite(tInnerNear)) {
    const pointLocal = rayOriginLocal.clone().addScaledVector(dir, tInnerNear);
    const { lat, lon } = vector3ToLatLon(pointLocal);
    return { pointLocal, distance: tInnerNear, lat, lon };
  }

  return null;
}
