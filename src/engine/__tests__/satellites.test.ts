import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { degreesLat, degreesLong, eciToGeodetic, gstime } from 'satellite.js';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { EARTH_RADIUS_KM, eqjToThree, latLonToVector3 } from '@/engine/math/geo';
import { computeGroundTrackPoints, computeSatelliteFootprint } from '@/engine/satelliteFootprint';
import { ORBIT_REACH_DAYS, orbitFromRecord, propagateOrbit } from '@/engine/orbit';
import { isPointInEarthSunlight, SatelliteSystem } from '@/engine/SatelliteSystem';

function drawnVertexCount(line: THREE.Line): number {
  const pos = line.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return 0;
  return Math.min(pos.count, line.geometry.drawRange.count);
}

const MS_PER_DAY = 86_400_000;

function trackedSatellite(noradId: number) {
  const def = TRACKED_SATELLITES.find((s) => s.noradId === noradId);
  if (!def) throw new Error(`no satellite ${noradId}`);
  return def;
}

/** Latitude, longitude and height of a saved orbit at `date`. */
function placeAt(noradId: number, date: Date): { lat: number; lon: number; altKm: number } {
  const pv = propagateOrbit(orbitFromRecord(trackedSatellite(noradId).savedOrbit), date);
  if (!pv) throw new Error(`no position for ${noradId} at ${date.toISOString()}`);
  const gd = eciToGeodetic(pv.position, gstime(date));
  return { lat: degreesLat(gd.latitude), lon: degreesLong(gd.longitude), altKm: gd.height };
}

/** Kilometres along the ground between two places. */
function groundKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return latLonToVector3(a.lat, a.lon, 1).angleTo(latLonToVector3(b.lat, b.lon, 1)) * EARTH_RADIUS_KM;
}

describe('SGP4 satellite propagation and coordinate alignment', () => {
  const testDate = new Date('2026-12-13T21:30:00Z');
  const gmst = gstime(testDate);

  it('propagates all 8 saved orbits to valid geodetic positions and altitudes', () => {
    for (const def of TRACKED_SATELLITES) {
      const pv = propagateOrbit(orbitFromRecord(def.savedOrbit), testDate);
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
    const pv = propagateOrbit(orbitFromRecord(trackedSatellite(25544).savedOrbit), testDate)!;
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

  it("puts the ISS where NASA's published trajectory has it", () => {
    // NASA's ISS ephemeris of 28 December 2026 (ISS.OEM_J2K_EPH), turned to Earth-fixed coordinates with astronomy-engine.
    const nasa = [
      { time: '2026-12-31T12:30:00Z', lat: 51.75, lon: -157.3, withinKm: 30 },
      { time: '2027-01-01T02:00:00Z', lat: -8.68, lon: -96.85, withinKm: 30 },
      { time: '2027-01-04T00:00:00Z', lat: 49.55, lon: -9.82, withinKm: 80 },
      { time: '2027-01-10T00:00:00Z', lat: 50.65, lon: -6.72, withinKm: 300 },
    ];
    for (const { time, withinKm, ...place } of nasa) {
      const drawn = placeAt(25544, new Date(time));
      expect(groundKm(drawn, place), `ISS at ${time}`).toBeLessThan(withinKm);
      expect(drawn.altKm, `ISS height at ${time}`).toBeCloseTo(424, -1);
    }
  });

  it('keeps every satellite at its own height for years either side of its record', () => {
    // Followed as it is, the record of 31 December drops Tiangong out of orbit within weeks and loses it in the past.
    for (const { noradId, shortName, savedOrbit } of TRACKED_SATELLITES) {
      const epochMs = Date.parse(savedOrbit.EPOCH);
      const atEpochKm = placeAt(noradId, new Date(epochMs)).altKm;
      for (let days = -730; days <= 730; days += 7.3) {
        const { altKm } = placeAt(noradId, new Date(epochMs + days * MS_PER_DAY));
        expect(Math.abs(altKm - atEpochKm), `${shortName} ${days.toFixed(0)} days from its record`).toBeLessThan(50);
      }
    }
  });

  it('flies live records once they arrive, and keeps the saved orbit of a satellite whose record it cannot use', () => {
    const sys = new SatelliteSystem();
    const sunDir = new THREE.Vector3(1, 0, 0);
    const date = new Date('2027-01-01T02:00:00Z');
    const live = { ...trackedSatellite(25544).savedOrbit, EPOCH: '2026-12-31T20:00:00.000Z', MEAN_ANOMALY: 10 };
    const unusable = { ...trackedSatellite(20580).savedOrbit, MEAN_MOTION: 0 };
    const untracked = { ...live, NORAD_CAT_ID: 5 };
    expect(sys.applyLiveOrbits([live, unusable, untracked])).toBe(1);

    sys.update(date, sunDir, 2.5, true);
    const shown = new Map(sys.getTelemetryList().map((sat) => [sat.noradId, sat]));
    const expected = eciToGeodetic(propagateOrbit(orbitFromRecord(live), date)!.position, gstime(date));
    expect(shown.get(25544)).toMatchObject({ tleSource: 'live', tleEpochIso: live.EPOCH });
    expect(shown.get(25544)?.lat).toBeCloseTo(degreesLat(expected.latitude), 6);
    expect(shown.get(20580)).toMatchObject({ tleSource: 'cached', tleEpochIso: trackedSatellite(20580).savedOrbit.EPOCH });
    expect(shown.get(20580)?.altitudeKm).toBeGreaterThan(400);
    sys.dispose();
  });

  it("calls a position rough once the time shown is out of its record's reach", () => {
    const sys = new SatelliteSystem();
    const epochMs = Date.parse(trackedSatellite(25544).savedOrbit.EPOCH);
    const issIsRough = (days: number): boolean | undefined => {
      sys.update(new Date(epochMs + days * MS_PER_DAY), new THREE.Vector3(1, 0, 0), 2.5, true);
      return sys.getTelemetryList().find((sat) => sat.noradId === 25544)?.isRough;
    };
    expect([-ORBIT_REACH_DAYS - 0.1, -1, 0, ORBIT_REACH_DAYS - 0.1, ORBIT_REACH_DAYS + 0.1, 214].map(issIsRough)).toEqual([
      true, false, false, false, true, true,
    ]);
    sys.dispose();
  });

  it('computes physically accurate spherical horizon and 10° pass footprints across LEO, SSO, and GEO', () => {
    const iss = computeSatelliteFootprint(420);
    expect(iss.horizonRadiusKm).toBeCloseTo(2253, -1);
    expect(iss.passRadiusKm).toBeCloseTo(1389, -1);
    expect(iss.passRadiusKm).toBeLessThan(iss.horizonRadiusKm);
    expect(iss.earthCoveragePct).toBeCloseTo(3.09, 1);

    const noaa = computeSatelliteFootprint(825);
    expect(noaa.horizonRadiusKm).toBeGreaterThan(3000);
    expect(noaa.earthCoveragePct).toBeGreaterThan(5.5);

    const goes = computeSatelliteFootprint(35_786);
    expect(THREE.MathUtils.radToDeg(goes.horizonAngleRad)).toBeCloseTo(81.3, 1);
    expect(goes.horizonRadiusKm).toBeCloseTo(9041, -1);
    expect(goes.earthCoveragePct).toBeCloseTo(42.4, 1);
    expect(goes.earthCoveragePct).toBeLessThan(50);

    // Non-finite / non-positive altitudes fall back safely without NaN
    const safeNan = computeSatelliteFootprint(Number.NaN);
    expect(Number.isFinite(safeNan.horizonRadiusKm)).toBe(true);
    const safeLow = computeSatelliteFootprint(0);
    expect(safeLow.horizonRadiusKm).toBeGreaterThan(0);
  });

  it('propagates a rotating Earth-fixed ISS ground track showing ~23° westward nodal shift per orbit', () => {
    const satrec = orbitFromRecord(trackedSatellite(25544).savedOrbit).near;
    const periodMin = (2 * Math.PI) / satrec.no;
    const track = computeGroundTrackPoints(satrec, testDate, 0, periodMin, 90, 1.006);

    expect(track.points).toHaveLength(91);
    expect(track.samples).toHaveLength(91);
    for (const p of track.points) {
      expect(p.length()).toBeCloseTo(1.006, 4);
    }

    // After 1 orbital period (~93 min), Earth rotates ~23.2° eastward so the ground track shifts ~23° westward
    const start = track.samples[0];
    const end = track.samples[90];
    let deltaLon = end.lon - start.lon;
    if (deltaLon > 180) deltaLon -= 360;
    if (deltaLon < -180) deltaLon += 360;
    expect(deltaLon).toBeLessThan(-20);
    expect(deltaLon).toBeGreaterThan(-26);
  });

  it('updates SatelliteSystem footprint and ground track cleanly for LEO and GEO selections', () => {
    const sys = new SatelliteSystem();
    const sunDir = new THREE.Vector3(1, 0, 0);
    const nadirLine = sys.group.children[16] as THREE.Line;
    const footprintGroup = sys.group.children[17] as THREE.Group;
    const passRing = footprintGroup.children[1] as THREE.LineLoop;
    const horizonRing = footprintGroup.children[2] as THREE.LineLoop;
    const groundTrackGroup = sys.group.children[18] as THREE.Group;
    const pastLine = groundTrackGroup.children[0] as THREE.Line;
    const futureLine = groundTrackGroup.children[1] as THREE.Line;

    sys.setSelected(25544); // ISS (LEO)
    sys.update(testDate, sunDir, 2.5, true, 1.006);
    expect(sys.getSelected()).toBe(25544);
    expect(nadirLine.visible).toBe(true);
    expect(footprintGroup.visible).toBe(true);
    expect(passRing.visible).toBe(true);
    expect(horizonRing.scale.x).toBeGreaterThan(passRing.scale.x);
    expect(groundTrackGroup.visible).toBe(true);
    expect(pastLine.visible).toBe(true);
    expect(futureLine.visible).toBe(true);
    expect(drawnVertexCount(pastLine)).toBeGreaterThanOrEqual(2);
    expect(drawnVertexCount(futureLine)).toBeGreaterThanOrEqual(2);

    sys.setSelected(41866); // GOES-16 (GEO)
    sys.update(testDate, sunDir, 7.5, true, 1.006);
    expect(sys.getSelected()).toBe(41866);
    expect(footprintGroup.visible).toBe(true);
    expect(horizonRing.scale.x).toBeGreaterThan(0.9);
    expect(groundTrackGroup.visible).toBe(false);

    sys.setSelected(null);
    sys.update(testDate, sunDir, 2.5, true, 1.006);
    expect(nadirLine.visible).toBe(false);
    expect(footprintGroup.visible).toBe(false);
    expect(groundTrackGroup.visible).toBe(false);
    sys.dispose();
  });

  it('reuses pre-allocated VBOs without BufferGeometry dispose churn and throttles high-speed rebuilds', () => {
    let wallNowMs = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => wallNowMs);
    const sys = new SatelliteSystem();
    const sunDir = new THREE.Vector3(1, 0, 0);
    const issOrbitLine = sys.group.children[1] as THREE.Line;
    const groundTrackGroup = sys.group.children[18] as THREE.Group;
    const pastLine = groundTrackGroup.children[0] as THREE.Line;
    const futureLine = groundTrackGroup.children[1] as THREE.Line;

    try {
      sys.setSelected(25544);
      sys.update(testDate, sunDir, 2.5, true, 1.006);

      const orbitGeo = issOrbitLine.geometry;
      const pastGeo = pastLine.geometry;
      const futureGeo = futureLine.geometry;
      const orbitAttr = orbitGeo.getAttribute('position') as THREE.BufferAttribute;
      const initialOrbitVersion = orbitAttr.version;

      const disposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');

      // 10 frames at 10000x (+160 s sim, +16 ms wall per frame -> 160 ms < 250 ms cooldown)
      let simMs = testDate.getTime();
      for (let frame = 0; frame < 10; frame++) {
        simMs += 160_000;
        wallNowMs += 16;
        sys.update(new Date(simMs), sunDir, 2.5, true, 1.006);
      }

      expect(disposeSpy).not.toHaveBeenCalled();
      expect(issOrbitLine.geometry).toBe(orbitGeo);
      expect(pastLine.geometry).toBe(pastGeo);
      expect(futureLine.geometry).toBe(futureGeo);
      expect(orbitAttr.version).toBe(initialOrbitVersion);

      // Advance wall clock past the 250 ms cooldown (160 + 120 = 280 ms) -> in-place orbit update without dispose
      simMs += 160_000;
      wallNowMs += 120;
      sys.update(new Date(simMs), sunDir, 2.5, true, 1.006);

      expect(disposeSpy).not.toHaveBeenCalled();
      expect(issOrbitLine.geometry).toBe(orbitGeo);
      expect(orbitAttr.version).toBe(initialOrbitVersion + 1);
      disposeSpy.mockRestore();
    } finally {
      sys.dispose();
      perfSpy.mockRestore();
    }
  });

  it('keeps the past/future ground-track split anchored smoothly to nadir at 60x without 1-second snapping', () => {
    let wallNowMs = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => wallNowMs);
    const sys = new SatelliteSystem();
    const sunDir = new THREE.Vector3(1, 0, 0);
    const groundTrackGroup = sys.group.children[18] as THREE.Group;
    const pastLine = groundTrackGroup.children[0] as THREE.Line;
    const futureLine = groundTrackGroup.children[1] as THREE.Line;

    try {
      sys.setSelected(25544);
      sys.update(testDate, sunDir, 2.5, true, 1.006);

      // Advance +30 s simulated (0.5 s real at 60x, strictly below the legacy 60 s rebuild threshold)
      wallNowMs += 500;
      const nextDate = new Date(testDate.getTime() + 30_000);
      sys.update(nextDate, sunDir, 2.5, true, 1.006);

      const issTel = sys.getTelemetryList().find((s) => s.noradId === 25544)!;
      const expectedNadir = latLonToVector3(issTel.lat, issTel.lon, 1.0066);

      const futurePos = futureLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const futureStart = new THREE.Vector3(futurePos.getX(0), futurePos.getY(0), futurePos.getZ(0));

      const pastPos = pastLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const pastLastIdx = drawnVertexCount(pastLine) - 1;
      const pastEnd = new THREE.Vector3(
        pastPos.getX(pastLastIdx),
        pastPos.getY(pastLastIdx),
        pastPos.getZ(pastLastIdx),
      );

      expect(futureStart.distanceTo(expectedNadir)).toBeLessThan(0.0005);
      expect(pastEnd.distanceTo(expectedNadir)).toBeLessThan(0.0005);
    } finally {
      sys.dispose();
      perfSpy.mockRestore();
    }
  });

  it('rebuilds ground track and orbit curve immediately on +3h and -1.5h discrete jumps within the throttle window', () => {
    let wallNowMs = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => wallNowMs);
    const sys = new SatelliteSystem();
    const sunDir = new THREE.Vector3(1, 0, 0);
    const issOrbitLine = sys.group.children[1] as THREE.Line;
    const groundTrackGroup = sys.group.children[18] as THREE.Group;
    const pastLine = groundTrackGroup.children[0] as THREE.Line;
    const futureLine = groundTrackGroup.children[1] as THREE.Line;

    const assertNadirAligned = () => {
      const issTel = sys.getTelemetryList().find((s) => s.noradId === 25544)!;
      const expectedNadir = latLonToVector3(issTel.lat, issTel.lon, 1.0066);
      const futurePos = futureLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const futureStart = new THREE.Vector3(futurePos.getX(0), futurePos.getY(0), futurePos.getZ(0));
      const pastPos = pastLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const pastLastIdx = drawnVertexCount(pastLine) - 1;
      const pastEnd = new THREE.Vector3(
        pastPos.getX(pastLastIdx),
        pastPos.getY(pastLastIdx),
        pastPos.getZ(pastLastIdx),
      );
      expect(futureStart.distanceTo(expectedNadir)).toBeLessThan(0.0005);
      expect(pastEnd.distanceTo(expectedNadir)).toBeLessThan(0.0005);
    };

    try {
      sys.setSelected(25544);
      sys.update(testDate, sunDir, 2.5, true, 1.006);
      const disposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');

      const orbitGeo0 = issOrbitLine.geometry;
      const orbitVer0 = (orbitGeo0.getAttribute('position') as THREE.BufferAttribute).version;

      // +3h discrete jump 16 ms after a fresh rebuild (inside 250 ms cooldown and outside cache window)
      wallNowMs += 16;
      const plus3h = new Date(testDate.getTime() + 3 * 3_600_000);
      sys.update(plus3h, sunDir, 2.5, true, 1.006);

      assertNadirAligned();
      const orbitGeo1 = issOrbitLine.geometry;
      const orbitVer1 = (orbitGeo1.getAttribute('position') as THREE.BufferAttribute).version;
      expect(orbitGeo1 !== orbitGeo0 || orbitVer1 > orbitVer0).toBe(true);

      // -1.5h discrete jump 16 ms later
      wallNowMs += 16;
      const minus1p5h = new Date(plus3h.getTime() - 1.5 * 3_600_000);
      sys.update(minus1p5h, sunDir, 2.5, true, 1.006);

      assertNadirAligned();
      const orbitGeo2 = issOrbitLine.geometry;
      const orbitVer2 = (orbitGeo2.getAttribute('position') as THREE.BufferAttribute).version;
      expect(orbitGeo2 !== orbitGeo1 || orbitVer2 > orbitVer1).toBe(true);
      expect(disposeSpy).not.toHaveBeenCalled();
      disposeSpy.mockRestore();
    } finally {
      sys.dispose();
      perfSpy.mockRestore();
    }
  });

  it('rebuilds ground track and unselected LEO/SSO orbit curves immediately after jumps while hidden', () => {
    let wallNowMs = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => wallNowMs);
    const sys = new SatelliteSystem();
    const sunDir = new THREE.Vector3(1, 0, 0);
    const tiangongOrbitLine = sys.group.children[3] as THREE.Line; // unselected LEO
    const terraOrbitLine = sys.group.children[7] as THREE.Line; // unselected SSO
    const groundTrackGroup = sys.group.children[18] as THREE.Group;
    const pastLine = groundTrackGroup.children[0] as THREE.Line;
    const futureLine = groundTrackGroup.children[1] as THREE.Line;

    const assertNadirAligned = () => {
      const issTel = sys.getTelemetryList().find((s) => s.noradId === 25544)!;
      const expectedNadir = latLonToVector3(issTel.lat, issTel.lon, 1.0066);
      const futurePos = futureLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const futureStart = new THREE.Vector3(futurePos.getX(0), futurePos.getY(0), futurePos.getZ(0));
      const pastPos = pastLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const pastLastIdx = drawnVertexCount(pastLine) - 1;
      const pastEnd = new THREE.Vector3(
        pastPos.getX(pastLastIdx),
        pastPos.getY(pastLastIdx),
        pastPos.getZ(pastLastIdx),
      );
      expect(futureStart.distanceTo(expectedNadir)).toBeLessThan(0.0005);
      expect(pastEnd.distanceTo(expectedNadir)).toBeLessThan(0.0005);
    };

    try {
      sys.setSelected(25544);
      sys.update(testDate, sunDir, 2.5, true, 1.006);
      const disposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');

      const tiangongGeo0 = tiangongOrbitLine.geometry;
      const tiangongVer0 = (tiangongGeo0.getAttribute('position') as THREE.BufferAttribute).version;
      const terraGeo0 = terraOrbitLine.geometry;
      const terraVer0 = (terraGeo0.getAttribute('position') as THREE.BufferAttribute).version;

      // +8h jump while satellites layer is hidden, then re-shown 16 ms later
      const plus8h = new Date(testDate.getTime() + 8 * 3_600_000);
      wallNowMs += 16;
      sys.update(plus8h, sunDir, 2.5, false, 1.006);
      wallNowMs += 16;
      sys.update(plus8h, sunDir, 2.5, true, 1.006);

      assertNadirAligned();
      const tiangongGeo1 = tiangongOrbitLine.geometry;
      const tiangongVer1 = (tiangongGeo1.getAttribute('position') as THREE.BufferAttribute).version;
      const terraGeo1 = terraOrbitLine.geometry;
      const terraVer1 = (terraGeo1.getAttribute('position') as THREE.BufferAttribute).version;
      expect(tiangongGeo1 !== tiangongGeo0 || tiangongVer1 > tiangongVer0).toBe(true);
      expect(terraGeo1 !== terraGeo0 || terraVer1 > terraVer0).toBe(true);

      // +90d jump while hidden, then re-shown 16 ms later
      const plus90d = new Date(plus8h.getTime() + 90 * 86_400_000);
      wallNowMs += 16;
      sys.update(plus90d, sunDir, 2.5, false, 1.006);
      wallNowMs += 16;
      sys.update(plus90d, sunDir, 2.5, true, 1.006);

      assertNadirAligned();
      const tiangongGeo2 = tiangongOrbitLine.geometry;
      const tiangongVer2 = (tiangongGeo2.getAttribute('position') as THREE.BufferAttribute).version;
      const terraGeo2 = terraOrbitLine.geometry;
      const terraVer2 = (terraGeo2.getAttribute('position') as THREE.BufferAttribute).version;
      expect(tiangongGeo2 !== tiangongGeo1 || tiangongVer2 > tiangongVer1).toBe(true);
      expect(terraGeo2 !== terraGeo1 || terraVer2 > terraVer1).toBe(true);
      expect(disposeSpy).not.toHaveBeenCalled();
      disposeSpy.mockRestore();
    } finally {
      sys.dispose();
      perfSpy.mockRestore();
    }
  });

  it('preserves the ground-track cache on no-op setSelected calls for the already-selected satellite', () => {
    let wallNowMs = 1000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => wallNowMs);
    const sys = new SatelliteSystem();
    const sunDir = new THREE.Vector3(1, 0, 0);
    const groundTrackGroup = sys.group.children[18] as THREE.Group;
    const pastLine = groundTrackGroup.children[0] as THREE.Line;
    const futureLine = groundTrackGroup.children[1] as THREE.Line;

    try {
      sys.setSelected(25544);
      sys.update(testDate, sunDir, 2.5, true, 1.006);
      const disposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');

      const internals = sys as unknown as {
        groundTrackCacheCount?: number;
        lastGroundTrackWallMs?: number;
      };
      const initialCacheCount = internals.groundTrackCacheCount;
      expect(typeof initialCacheCount).toBe('number');
      expect(initialCacheCount).toBeGreaterThan(2);
      expect(internals.lastGroundTrackWallMs).toBe(1000);

      // Repeated no-op selection (as triggered by unrelated dispatch() calls) must not wipe the cache
      sys.setSelected(25544);
      expect(internals.groundTrackCacheCount).toBe(initialCacheCount);

      wallNowMs += 16;
      sys.update(new Date(testDate.getTime() + 30_000), sunDir, 2.5, true, 1.006);
      expect(internals.lastGroundTrackWallMs).toBe(1000);
      expect(disposeSpy).not.toHaveBeenCalled();

      const issTel = sys.getTelemetryList().find((s) => s.noradId === 25544)!;
      const expectedNadir = latLonToVector3(issTel.lat, issTel.lon, 1.0066);
      const futurePos = futureLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const futureStart = new THREE.Vector3(futurePos.getX(0), futurePos.getY(0), futurePos.getZ(0));
      const pastPos = pastLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const pastLastIdx = drawnVertexCount(pastLine) - 1;
      const pastEnd = new THREE.Vector3(
        pastPos.getX(pastLastIdx),
        pastPos.getY(pastLastIdx),
        pastPos.getZ(pastLastIdx),
      );
      expect(futureStart.distanceTo(expectedNadir)).toBeLessThan(0.0005);
      expect(pastEnd.distanceTo(expectedNadir)).toBeLessThan(0.0005);
      disposeSpy.mockRestore();
    } finally {
      sys.dispose();
      perfSpy.mockRestore();
    }
  });
});
