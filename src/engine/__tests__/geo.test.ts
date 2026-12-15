import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  eqjToThree,
  formatCoordDD,
  formatCoordDMS,
  haversineDistanceKm,
  latLonToVector3,
  vector3ToLatLon,
} from '@/engine/math/geo';

describe('geodetic and celestial coordinate math', () => {
  it('aligns Prime Meridian (0°, 0°) and cardinal directions with Three.js SphereGeometry', () => {
    const prime = latLonToVector3(0, 0, 1);
    expect(prime.x).toBeCloseTo(1, 6);
    expect(prime.y).toBeCloseTo(0, 6);
    expect(prime.z).toBeCloseTo(0, 6);

    const east90 = latLonToVector3(0, 90, 1);
    expect(east90.x).toBeCloseTo(0, 6);
    expect(east90.z).toBeCloseTo(-1, 6);

    const west90 = latLonToVector3(0, -90, 1);
    expect(west90.x).toBeCloseTo(0, 6);
    expect(west90.z).toBeCloseTo(1, 6);

    const northPole = latLonToVector3(90, 0, 1);
    expect(northPole.y).toBeCloseTo(1, 6);
    expect(Math.hypot(northPole.x, northPole.z)).toBeCloseTo(0, 6);
  });

  it('round-trips latLonToVector3 and vector3ToLatLon within 1e-6 degrees', () => {
    const samples = [
      { lat: 40.7128, lon: -74.006 },
      { lat: 35.6762, lon: 139.6503 },
      { lat: -33.8688, lon: 151.2093 },
      { lat: -22.9068, lon: -43.1729 },
      { lat: 69.6492, lon: 18.9553 },
      { lat: 0, lon: 179.5 },
    ];

    for (const s of samples) {
      const vec = latLonToVector3(s.lat, s.lon, 1.0);
      const back = vector3ToLatLon(vec);
      expect(back.lat).toBeCloseTo(s.lat, 6);
      expect(back.lon).toBeCloseTo(s.lon, 6);
    }
  });

  it('preserves right-handedness in eqjToThree basis mapping', () => {
    const x = eqjToThree(1, 0, 0);
    const y = eqjToThree(0, 1, 0);
    const z = eqjToThree(0, 0, 1);
    const cross = new THREE.Vector3().crossVectors(x, y);
    expect(cross.distanceTo(z)).toBeCloseTo(0, 6);
  });

  it('computes accurate great-circle Haversine distance (NYC to London ≈ 5,570 km)', () => {
    const dist = haversineDistanceKm(40.7128, -74.006, 51.5074, -0.1278);
    expect(dist).toBeGreaterThan(5540);
    expect(dist).toBeLessThan(5600);
  });

  it('formats DMS and DD coordinate strings cleanly', () => {
    expect(formatCoordDMS(40.5, 'N', 'S')).toBe(`40°30'00" N`);
    expect(formatCoordDMS(-74.25, 'E', 'W')).toBe(`74°15'00" W`);
    expect(formatCoordDD(-33.8688, 'N', 'S', 2)).toBe('33.87° S');
  });
});
