/**
 * Where TERRA draws the International Space Station, checked against NASA rather than against another orbit model.
 * In its own file, and through SatelliteSystem alone, so that it can also be run on older versions of the code.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { haversineDistanceKm } from '@/engine/math/geo';
import { SatelliteSystem } from '@/engine/SatelliteSystem';

/** NASA's ISS ephemeris of 28 December 2026 (ISS.OEM_J2K_EPH), turned to Earth-fixed coordinates with astronomy-engine. */
const NASA_ISS = [
  { time: '2026-12-31T12:30:00Z', lat: 51.75, lon: -157.3, withinKm: 30 },
  { time: '2027-01-01T02:00:00Z', lat: -8.68, lon: -96.85, withinKm: 30 },
  { time: '2027-01-04T00:00:00Z', lat: 49.55, lon: -9.82, withinKm: 80 },
  { time: '2027-01-10T00:00:00Z', lat: 50.65, lon: -6.72, withinKm: 300 },
];

describe('the International Space Station on its saved orbit', () => {
  it.each(NASA_ISS)('is where NASA’s published trajectory has it at $time', ({ time, lat, lon, withinKm }) => {
    const system = new SatelliteSystem();
    system.update(new Date(time), new THREE.Vector3(1, 0, 0), 2.5, true);
    const iss = system.getTelemetryList().find((satellite) => satellite.noradId === 25544)!;
    expect(haversineDistanceKm(iss.lat, iss.lon, lat, lon)).toBeLessThan(withinKm);
    expect(iss.altitudeKm).toBeCloseTo(424, -1);
    system.dispose();
  });
});
