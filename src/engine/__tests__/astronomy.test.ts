import * as Astronomy from 'astronomy-engine';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  classifyDaylightPhase,
  computeAstronomyState,
  computeSurfaceSolarInfo,
} from '@/engine/AstronomySystem';
import { eqjToThree, latLonToVector3 } from '@/engine/math/geo';

describe('astronomical ephemeris system', () => {
  it('computes accurate subsolar declination on solstices and equinox', () => {
    const juneSolstice = computeAstronomyState(new Date('2026-06-21T12:00:00Z'));
    expect(juneSolstice.subsolarLat).toBeGreaterThan(23.3);
    expect(juneSolstice.subsolarLat).toBeLessThan(23.5);

    const decSolstice = computeAstronomyState(new Date('2026-12-21T12:00:00Z'));
    expect(decSolstice.subsolarLat).toBeLessThan(-23.3);
    expect(decSolstice.subsolarLat).toBeGreaterThan(-23.5);

    const marchEquinox = computeAstronomyState(new Date('2026-03-20T14:45:00Z'));
    expect(Math.abs(marchEquinox.subsolarLat)).toBeLessThan(0.25);
  });

  it('aligns rotated Earth-fixed subsolar vector with inertial Sun direction', () => {
    const date = new Date('2026-12-13T18:30:00Z');
    const astro = computeAstronomyState(date);

    // Transform local subsolar point by earthSpinGroup rotation.y = +gmstRad
    const localSubsolar = latLonToVector3(astro.subsolarLat, astro.subsolarLon, 1.0);
    const rotatedToEq = localSubsolar.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), astro.gmstRad);

    expect(rotatedToEq.dot(astro.sunDirectionEq)).toBeGreaterThan(0.99999);
  });

  it('classifies Daylight at the subsolar point and Night at its antipode', () => {
    const date = new Date('2026-06-21T12:00:00Z');
    const astro = computeAstronomyState(date);

    const noonInfo = computeSurfaceSolarInfo(date, astro.subsolarLat, astro.subsolarLon, astro.subsolarLon);
    expect(noonInfo.altitudeDeg).toBeGreaterThan(88);
    expect(noonInfo.daylightPhase).toBe('Daylight');
    expect(noonInfo.localSolarTime).toBe('12:00 LST');

    const antiLon = astro.subsolarLon > 0 ? astro.subsolarLon - 180 : astro.subsolarLon + 180;
    const nightInfo = computeSurfaceSolarInfo(date, -astro.subsolarLat, antiLon, astro.subsolarLon);
    expect(nightInfo.altitudeDeg).toBeLessThan(-85);
    expect(nightInfo.daylightPhase).toBe('Night');
  });

  it('returns physically valid geocentric lunar direction (free of topocentric parallax) and phase fraction', () => {
    const date = new Date('2026-12-13T21:00:00Z');
    const astro = computeAstronomyState(date);
    expect(astro.moonDistanceKm).toBeGreaterThan(355_000);
    expect(astro.moonDistanceKm).toBeLessThan(407_000);
    expect(astro.moonPhaseFraction).toBeGreaterThanOrEqual(0);
    expect(astro.moonPhaseFraction).toBeLessThanOrEqual(1);
    expect(astro.moonDirectionEq.length()).toBeCloseTo(1, 5);

    // Compare directly against geocentric GeoMoon rotated from EQJ to EQD (true equator of date)
    const time = Astronomy.MakeTime(date);
    const moonEqj = Astronomy.GeoMoon(time);
    const moonEqd = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(time), moonEqj);
    const expectedDir = eqjToThree(moonEqd.x, moonEqd.y, moonEqd.z).normalize();
    const angErrDeg = THREE.MathUtils.radToDeg(
      Math.acos(THREE.MathUtils.clamp(astro.moonDirectionEq.dot(expectedDir), -1, 1)),
    );
    expect(angErrDeg).toBeLessThan(0.01);
  });

  it('classifies twilight phases using geometric solar altitude without double-counting atmospheric refraction', () => {
    expect(classifyDaylightPhase(6.5)).toBe('Daylight');
    expect(classifyDaylightPhase(0.0)).toBe('Golden Hour');
    expect(classifyDaylightPhase(-0.8)).toBe('Golden Hour');
    expect(classifyDaylightPhase(-0.9)).toBe('Civil Twilight');
    expect(classifyDaylightPhase(-6.1)).toBe('Nautical Twilight');
    expect(classifyDaylightPhase(-12.1)).toBe('Astronomical Twilight');
    expect(classifyDaylightPhase(-18.1)).toBe('Night');
  });
});
