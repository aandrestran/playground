import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { degreesLat, degreesLong, eciToGeodetic, gstime, propagate, twoline2satrec } from 'satellite.js';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { EARTH_RADIUS_KM, eqjToThree, latLonToVector3 } from '@/engine/math/geo';
import { isPointInEarthSunlight } from '@/engine/SatelliteSystem';
import { parseTleEpochIso, validateAndParseTle, verifyTleChecksum } from '@/services/tleService';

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

  it('computes spacecraft eclipse geometry using physical ECI radius rather than clamped visual radius', () => {
    const sunDir = new THREE.Vector3(1, 0, 0);
    // Physical ISS at 420 km altitude (r = 1.066R) slightly behind terminator at x = -0.4, y = 0.988 (perp < 1.0 -> eclipsed)
    const physicalEclipsed = new THREE.Vector3(-0.4, 0.988, 0);
    expect(isPointInEarthSunlight(physicalEclipsed, sunDir)).toBe(false);

    // Same direction scaled up to visual clearance 1.095R would falsely appear sunlit if clamped first
    const visuallyClamped = physicalEclipsed.clone().normalize().multiplyScalar(1.095);
    expect(isPointInEarthSunlight(visuallyClamped, sunDir)).toBe(true);

    // Spacecraft on sunward side is always sunlit
    expect(isPointInEarthSunlight(new THREE.Vector3(0.5, 0.95, 0), sunDir)).toBe(true);
  });

  it('validates TLE line length, checksums, NORAD ID match, and line-1 epoch parsing', () => {
    const iss = TRACKED_SATELLITES.find((s) => s.noradId === 25544)!;
    expect(verifyTleChecksum(iss.fallbackTle.line1)).toBe(true);
    expect(verifyTleChecksum(iss.fallbackTle.line2)).toBe(true);

    const valid = validateAndParseTle(25544, iss.fallbackTle.line1, iss.fallbackTle.line2);
    expect(valid).not.toBeNull();
    expect(valid?.noradId).toBe(25544);
    expect(valid?.epochIso).toBe(parseTleEpochIso(iss.fallbackTle.line1));

    // Wrong NORAD ID rejected
    expect(validateAndParseTle(99999, iss.fallbackTle.line1, iss.fallbackTle.line2)).toBeNull();

    // Corrupted checksum digit rejected
    const badDigit = (Number(iss.fallbackTle.line1[68]) + 1) % 10;
    const corruptedLine1 = `${iss.fallbackTle.line1.slice(0, 68)}${badDigit}`;
    expect(verifyTleChecksum(corruptedLine1)).toBe(false);
    expect(validateAndParseTle(25544, corruptedLine1, iss.fallbackTle.line2)).toBeNull();
  });
});
