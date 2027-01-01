/**
 * Where TERRA draws the two crewed stations, checked against their operators' trajectories rather than against
 * another orbit model. Through SatelliteSystem alone, so that it can also be run on older versions of the code.
 *
 * These are the orbits saved in src/data/satellites.ts. They were wrong for weeks without a test noticing, so
 * whoever refreshes them should bring new rows: the ISS's are copied from NASA's current file,
 * https://nasa-public-data.s3.amazonaws.com/iss-coords/current/ISS_OEM/ISS.OEM_J2K_EPH.txt
 */
import { MakeTime, RotateVector, Rotation_EQJ_EQD, SiderealTime, Vector } from 'astronomy-engine';
import { degreesLat, degreesLong, eciToGeodetic } from 'satellite.js';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { haversineDistanceKm } from '@/engine/math/geo';
import { SatelliteSystem } from '@/engine/SatelliteSystem';

/** NASA's trajectory of 28 December 2026: UTC, then kilometres from Earth's centre along the axes of J2000. */
const NASA_ISS = [
  { row: '2026-12-31T12:23:00.000 -81.365682310030 4950.330032374170 4648.521362664190', withinKm: 30 },
  { row: '2027-01-01T02:03:00.000 5165.020404255200 4422.173447624730 40.853639327357', withinKm: 30 },
  { row: '2027-01-04T00:03:00.000 -1515.395631499550 3937.646681783240 5319.187605052290', withinKm: 40 },
  { row: '2027-01-10T00:03:00.000 -2238.499400721620 4079.243664837900 4944.314995666400', withinKm: 120 },
];

/** China's flight plan for Tiangong, as CelesTrak publishes it in pieces (supplemental data of 1 January 2027). */
const PLANNED_TIANGONG = [
  { time: '2027-01-02T00:00:00Z', lat: -4.85, lon: -82.13, withinKm: 30 },
  { time: '2027-01-04T00:00:00Z', lat: -41.62, lon: -10.41, withinKm: 80 },
  { time: '2027-01-05T18:45:00Z', lat: -16.48, lon: -16.12, withinKm: 150 },
];

/** The place below a row of NASA's file, turned from the stars' frame to Earth's without satellite.js's own clock. */
function placeOf(row: string): { time: Date; lat: number; lon: number } {
  const [utc, ...xyz] = row.split(' ');
  const time = new Date(`${utc}Z`);
  const astroTime = MakeTime(time);
  const [x, y, z] = xyz.map(Number);
  const ofDate = RotateVector(Rotation_EQJ_EQD(astroTime), new Vector(x, y, z, astroTime));
  const turn = (SiderealTime(astroTime) * Math.PI) / 12;
  const fixed = {
    x: ofDate.x * Math.cos(turn) + ofDate.y * Math.sin(turn),
    y: ofDate.y * Math.cos(turn) - ofDate.x * Math.sin(turn),
    z: ofDate.z,
  };
  const { latitude, longitude } = eciToGeodetic(fixed, 0);
  return { time, lat: degreesLat(latitude), lon: degreesLong(longitude) };
}

function drawnAt(noradId: number, time: Date) {
  const system = new SatelliteSystem();
  system.update(time, new THREE.Vector3(1, 0, 0), 2.5, true);
  const satellite = system.getTelemetryList().find((sat) => sat.noradId === noradId)!;
  system.dispose();
  return satellite;
}

describe('the crewed stations on their saved orbits', () => {
  it.each(NASA_ISS)('the ISS is where NASA has it: $row', ({ row, withinKm }) => {
    const { time, lat, lon } = placeOf(row);
    const iss = drawnAt(25544, time);
    expect(haversineDistanceKm(iss.lat, iss.lon, lat, lon)).toBeLessThan(withinKm);
  });

  it.each(PLANNED_TIANGONG)('Tiangong is where its flight plan has it at $time', ({ time, lat, lon, withinKm }) => {
    const tiangong = drawnAt(48274, new Date(time));
    expect(haversineDistanceKm(tiangong.lat, tiangong.lon, lat, lon)).toBeLessThan(withinKm);
  });
});
