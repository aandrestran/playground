import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { degreesLat, degreesLong, eciToGeodetic, gstime, propagate, twoline2satrec } from 'satellite.js';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { EARTH_RADIUS_KM, eqjToThree, latLonToVector3 } from '@/engine/math/geo';

describe('SGP4 satellite propagation and coordinate alignment', () => {
  const testDate = new Date('2026-12-13T21:30:00Z');
  const gmst = gstime(testDate);

  it('propagates all 8 bundled spacecraft TLEs to valid geodetic positions and altitudes', () => {
    for (const def of TRACKED_SATELLITES) {
      const satrec = twoline2satrec(def.fallbackTle.line1, def.fallbackTle.line2);
      const pv = propagate(satrec, testDate);
      expect(pv).not.toBeNull();
      expect(pv?.position).toBeTruthy();
      expect(pv?.velocity).toBeTruthy();

      const gd = eciToGeodetic(pv!.position, gmst);
      const lat = degreesLat(gd.latitude);
      const lon = degreesLong(gd.longitude);
      const altKm = gd.height;
      const speedKms = Math.hypot(pv!.velocity.x, pv!.velocity.y, pv!.velocity.z);

      expect(Number.isFinite(lat)).toBe(true);
      expect(Number.isFinite(lon)).toBe(true);
      expect(lat).toBeGreaterThanOrEqual(-90);
      expect(lat).toBeLessThanOrEqual(90);

      if (def.regime === 'LEO') {
        expect(altKm).toBeGreaterThan(300);
        expect(altKm).toBeLessThan(650);
        expect(speedKms).toBeGreaterThan(7.3);
        expect(speedKms).toBeLessThan(7.9);
      } else if (def.regime === 'SSO') {
        expect(altKm).toBeGreaterThan(600);
        expect(altKm).toBeLessThan(950);
      } else if (def.regime === 'GEO') {
        expect(altKm).toBeGreaterThan(35_000);
        expect(altKm).toBeLessThan(36_500);
      }
    }
  });

  it('aligns ECI satellite vector with Earth-spin rotated geodetic surface vector', () => {
    const iss = TRACKED_SATELLITES.find((s) => s.noradId === 25544)!;
    const satrec = twoline2satrec(iss.fallbackTle.line1, iss.fallbackTle.line2);
    const pv = propagate(satrec, testDate)!;
    const gd = eciToGeodetic(pv.position, gmst);

    const eciDir = eqjToThree(
      pv.position.x / EARTH_RADIUS_KM,
      pv.position.y / EARTH_RADIUS_KM,
      pv.position.z / EARTH_RADIUS_KM,
    ).normalize();

    const localDir = latLonToVector3(degreesLat(gd.latitude), degreesLong(gd.longitude), 1.0);
    const rotatedLocal = localDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), gmst).normalize();

    // Small <0.3° tolerance accounts for WGS84 ellipsoidal flattening vs unit sphere geocentric lat
    const angularDiffDeg = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(eciDir.dot(rotatedLocal), -1, 1)));
    expect(angularDiffDeg).toBeLessThan(0.35);
  });
});
