import * as Astronomy from 'astronomy-engine';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  classifyDaylightPhase,
  computeAstronomyState,
  computeSolarRiseSet,
  computeSurfaceSolarInfo,
  getAntipode,
  getClimateBand,
  getLocalSolarDayStartUtcMs,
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

describe('LOC-06 deterministic local-day ephemeris & geography helpers', () => {
  const DAY = 86_400_000;

  it('computes Tokyo sunrise/sunset inside its local solar day with a plausible winter day length', () => {
    const date = new Date('2026-12-14T03:00:00Z');
    const info = computeSolarRiseSet(35.6762, 139.6503, date)!;
    expect(info.polarState).toBe('normal');
    const start = getLocalSolarDayStartUtcMs(139.6503, date);
    expect(info.sunriseUtcMs!).toBeGreaterThan(start);
    expect(info.sunsetUtcMs!).toBeLessThan(start + DAY);
    expect(info.sunsetUtcMs!).toBeGreaterThan(info.sunriseUtcMs!);
    // Tokyo Dec 14 sunrise ≈ 06:42 JST (21:42Z prev day), sunset ≈ 16:29 JST (07:29Z)
    expect(Math.abs(info.sunriseUtcMs! - Date.parse('2026-12-13T21:42:00Z'))).toBeLessThan(5 * 60_000);
    expect(Math.abs(info.sunsetUtcMs! - Date.parse('2026-12-14T07:29:00Z'))).toBeLessThan(5 * 60_000);
    expect(info.daylightMinutes!).toBeGreaterThan(9 * 60 + 35);
    expect(info.daylightMinutes!).toBeLessThan(9 * 60 + 55);
    // Noon altitude ≈ 90 - 35.68 - 23.2 ≈ 31.1°
    expect(info.solarNoonAltDeg).toBeGreaterThan(30);
    expect(info.solarNoonAltDeg).toBeLessThan(32.5);
  });

  it('is deterministic for any instant within the same local solar day', () => {
    const lon = 139.6503;
    const start = getLocalSolarDayStartUtcMs(lon, new Date('2026-12-14T03:00:00Z'));
    const a = computeSolarRiseSet(35.6762, lon, new Date(start + 60_000));
    const b = computeSolarRiseSet(35.6762, lon, new Date(start + DAY - 60_000));
    expect(a).toEqual(b);
  });

  it('gives Quito ≈12 h of daylight and a near-zenith noon Sun at equinox', () => {
    const info = computeSolarRiseSet(-0.1807, -78.4678, new Date('2026-03-20T17:00:00Z'))!;
    expect(info.polarState).toBe('normal');
    expect(info.daylightMinutes!).toBeGreaterThan(12 * 60 - 2);
    expect(info.daylightMinutes!).toBeLessThan(12 * 60 + 15);
    expect(info.solarNoonAltDeg).toBeGreaterThan(89);
    const dec = computeSolarRiseSet(-0.1807, -78.4678, new Date('2026-12-21T17:00:00Z'))!;
    expect(Math.abs(dec.daylightMinutes! - 12 * 60)).toBeLessThan(15);
  });

  it('classifies Tromsø midnight sun in June and polar night in December', () => {
    const june = computeSolarRiseSet(69.6492, 18.9553, new Date('2026-06-21T12:00:00Z'))!;
    expect(june.polarState).toBe('polar-day');
    expect(june.sunriseUtcMs).toBeNull();
    expect(june.sunsetUtcMs).toBeNull();
    expect(june.daylightMinutes).toBe(1440);
    expect(june.solarNoonAltDeg).toBeGreaterThan(43);

    const dec = computeSolarRiseSet(69.6492, 18.9553, new Date('2026-12-21T12:00:00Z'))!;
    expect(dec.polarState).toBe('polar-night');
    expect(dec.sunriseUtcMs).toBeNull();
    expect(dec.sunsetUtcMs).toBeNull();
    expect(dec.daylightMinutes).toBe(0);
    expect(dec.solarNoonAltDeg).toBeLessThan(-2);
  });

  it('mirrors the seasons at McMurdo Station (southern hemisphere)', () => {
    const dec = computeSolarRiseSet(-77.8463, 166.6682, new Date('2026-12-21T00:00:00Z'))!;
    expect(dec.polarState).toBe('polar-day');
    expect(dec.daylightMinutes).toBe(1440);
    expect(dec.solarNoonAltDeg).toBeGreaterThan(34);
    const june = computeSolarRiseSet(-77.8463, 166.6682, new Date('2026-06-21T00:00:00Z'))!;
    expect(june.polarState).toBe('polar-night');
    expect(june.daylightMinutes).toBe(0);
  });

  it('handles the poles without throwing', () => {
    const north = computeSolarRiseSet(90, 0, new Date('2026-06-21T12:00:00Z'))!;
    expect(north.polarState).toBe('polar-day');
    const south = computeSolarRiseSet(-90, 0, new Date('2026-06-21T12:00:00Z'))!;
    expect(south.polarState).toBe('polar-night');
  });

  it('reports polar night, not polar day, when the grazing Sun never clears the horizon', () => {
    // End of the polar night at 80°S: the Sun's centre peaks at ≈ -0.8330°, above the nominal -0.833°
    // limit but still below the horizon for the real (smaller, near-aphelion) solar disc, so it never rises.
    const date = new Date('2026-08-25T07:00:00Z');
    const start = getLocalSolarDayStartUtcMs(-170, date);
    const observer = new Astronomy.Observer(-80, -170, 0);
    expect(Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, +1, new Date(start), 1)).toBeNull();
    const info = computeSolarRiseSet(-80, -170, date)!;
    expect(info.sunriseUtcMs).toBeNull();
    expect(info.sunsetUtcMs).toBeNull();
    expect(info.polarState).toBe('polar-night');
    expect(info.daylightMinutes).toBe(0);
  });

  it('handles single-crossing transition days around the Tromsø midnight-sun season', () => {
    // Last sunrise before midnight sun: rises but never sets within the local day
    const may = computeSolarRiseSet(69.6492, 18.9553, new Date('2026-05-18T12:00:00Z'))!;
    expect(may.polarState).toBe('normal');
    expect(may.sunriseUtcMs).not.toBeNull();
    expect(may.sunsetUtcMs).toBeNull();
    expect(may.daylightMinutes!).toBeGreaterThan(1380);
    expect(may.daylightMinutes!).toBeLessThan(1440);
    // First sunset after midnight sun: up at local midnight, sets once
    const jul = computeSolarRiseSet(69.6492, 18.9553, new Date('2026-07-25T12:00:00Z'))!;
    expect(jul.polarState).toBe('normal');
    expect(jul.sunriseUtcMs).toBeNull();
    expect(jul.sunsetUtcMs).not.toBeNull();
    expect(jul.daylightMinutes!).toBeGreaterThan(1380);
    expect(jul.daylightMinutes!).toBeLessThan(1440);
  });

  it('windows date-line longitudes into their own local days', () => {
    const date = new Date('2026-09-10T00:00:00Z');
    for (const lon of [180, -180, 179.99, -179.99]) {
      const info = computeSolarRiseSet(-17.7134, lon, date)!;
      const start = getLocalSolarDayStartUtcMs(lon, date);
      expect(info.polarState).toBe('normal');
      expect(info.sunriseUtcMs!).toBeGreaterThanOrEqual(start);
      expect(info.sunriseUtcMs!).toBeLessThanOrEqual(start + DAY);
      expect(info.sunsetUtcMs!).toBeGreaterThanOrEqual(start);
      expect(info.sunsetUtcMs!).toBeLessThanOrEqual(start + DAY);
    }
    // +179.99 (≈UTC+12) and -179.99 (≈UTC-12) at the same instant carry different local calendar
    // labels (Sep 10 vs Sep 9 local), but they are physically ~1.1 km apart, so their local solar days
    // span the same UTC window (12:00Z→12:00Z, offset only by 0.02° ≈ 4.8 s) and see the same sunrise.
    const eastStart = getLocalSolarDayStartUtcMs(179.99, date);
    const westStart = getLocalSolarDayStartUtcMs(-179.99, date);
    expect(Math.abs(eastStart - westStart)).toBeLessThan(10_000);
    const eastLocalDay = new Date(eastStart + (179.99 / 15) * 3_600_000 + DAY / 2).toISOString().slice(0, 10);
    const westLocalDay = new Date(westStart + (-179.99 / 15) * 3_600_000 + DAY / 2).toISOString().slice(0, 10);
    expect(eastLocalDay).toBe('2026-09-10');
    expect(westLocalDay).toBe('2026-09-09');
    const east = computeSolarRiseSet(-17.7134, 179.99, date)!;
    const west = computeSolarRiseSet(-17.7134, -179.99, date)!;
    expect(Math.abs(west.sunriseUtcMs! - east.sunriseUtcMs!)).toBeLessThan(60_000);
    expect(Math.abs(west.sunsetUtcMs! - east.sunsetUtcMs!)).toBeLessThan(60_000);
    expect(Math.abs(east.daylightMinutes! - west.daylightMinutes!)).toBeLessThanOrEqual(1);
    // 180 and -180 are the same meridian: identical UTC window and results; 540 normalises to 180
    expect(getLocalSolarDayStartUtcMs(180, date)).toBe(getLocalSolarDayStartUtcMs(-180, date));
    expect(computeSolarRiseSet(-17.7134, 180, date)).toEqual(computeSolarRiseSet(-17.7134, -180, date));
    expect(computeSolarRiseSet(-17.7134, 180, date)).toEqual(computeSolarRiseSet(-17.7134, 540, date));
  });

  it('returns safe nulls for NaN / non-finite / out-of-range inputs', () => {
    const d = new Date('2026-06-21T12:00:00Z');
    expect(computeSolarRiseSet(Number.NaN, 0, d)).toBeNull();
    expect(computeSolarRiseSet(0, Number.NaN, d)).toBeNull();
    expect(computeSolarRiseSet(Number.POSITIVE_INFINITY, 0, d)).toBeNull();
    expect(computeSolarRiseSet(91, 0, d)).toBeNull();
    expect(computeSolarRiseSet(10, 10, new Date('invalid'))).toBeNull();
    expect(getClimateBand(Number.NaN)).toBeNull();
    expect(getClimateBand(-95)).toBeNull();
    expect(getAntipode(Number.NaN, 10)).toBeNull();
    expect(getAntipode(10, Number.NaN)).toBeNull();
    expect(getAntipode(100, 10)).toBeNull();
  });

  it('classifies latitude climate bands symmetrically', () => {
    expect(getClimateBand(0)).toBe('Tropical');
    expect(getClimateBand(-0.18)).toBe('Tropical');
    expect(getClimateBand(23.0)).toBe('Tropical');
    expect(getClimateBand(25.2)).toBe('Subtropical');
    expect(getClimateBand(35.68)).toBe('Temperate');
    expect(getClimateBand(-41.3)).toBe('Temperate');
    expect(getClimateBand(60.17)).toBe('Subpolar');
    expect(getClimateBand(69.65)).toBe('Polar');
    expect(getClimateBand(-77.85)).toBe('Polar');
    expect(getClimateBand(90)).toBe('Polar');
  });

  it('computes antipodes with longitude normalisation across the date line', () => {
    expect(getAntipode(35.6762, 139.6503)).toEqual({ lat: -35.6762, lon: expect.closeTo(-40.3497, 6) });
    expect(getAntipode(0, 0)).toEqual({ lat: 0, lon: 180 });
    expect(getAntipode(10, 180)).toEqual({ lat: -10, lon: 0 });
    expect(getAntipode(-10, -180)).toEqual({ lat: 10, lon: 0 });
    expect(getAntipode(45, -90)).toEqual({ lat: -45, lon: 90 });
    expect(getAntipode(-33.9, 151.2)!.lon).toBeCloseTo(-28.8, 6);
  });
});
