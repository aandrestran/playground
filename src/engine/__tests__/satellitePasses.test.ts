import { describe, expect, it } from 'vitest';
import { degreesToRadians, ecfToLookAngles, eciToEcf, gstime, radiansToDegrees } from 'satellite.js';
import { propagateOrbit } from '@/engine/orbit';
import {
  buildFallbackPassSources,
  formatPassCountdown,
  formatPassDuration,
  formatPassStartTime,
  formatSeenSpan,
  passPredictionBucket,
  predictSatellitePasses,
  selectDisplayPasses,
} from '@/engine/satellitePasses';
import type { SatellitePass } from '@/types/terra';

const MS_PER_HOUR = 3_600_000;
/** A few hours after the saved orbits were measured. */
const NEW_YEAR_MS = Date.parse('2027-01-01T00:00:00Z');

function independentElevationDeg(noradId: number, latDeg: number, lonDeg: number, utcMs: number): number {
  const src = buildFallbackPassSources().find((s) => s.noradId === noradId);
  if (!src) throw new Error(`Missing fallback satellite ${noradId}`);
  const date = new Date(utcMs);
  const pv = propagateOrbit(src.orbit, date);
  if (!pv || !pv.position) throw new Error(`SGP4 failed for ${noradId}`);
  const ecf = eciToEcf(pv.position, gstime(date));
  const look = ecfToLookAngles(
    { latitude: degreesToRadians(latDeg), longitude: degreesToRadians(lonDeg), height: 0 },
    ecf,
  );
  return radiansToDegrees(look.elevation);
}

describe('overhead satellite pass prediction', () => {
  const DEC_REF_MS = Date.parse('2026-12-27T12:00:00Z');
  const MAR_REF_MS = Date.parse('2026-03-20T12:00:00Z');

  it('predicts physically accurate non-GEO passes for Tokyo and matches independent SGP4 look angles', () => {
    const lat = 35.6762;
    const lon = 139.6503;
    const passes = predictSatellitePasses(lat, lon, DEC_REF_MS);

    expect(passes.length).toBeGreaterThanOrEqual(8);
    // GEO (GOES-16, NORAD 41866) never rises/sets and must be excluded.
    expect(passes.some((p) => p.noradId === 41866)).toBe(false);

    for (let i = 0; i < passes.length; i++) {
      const p = passes[i];
      if (i > 0) expect(p.riseMs).toBeGreaterThanOrEqual(passes[i - 1].riseMs);
      expect(p.riseMs).toBeLessThan(p.peakMs);
      expect(p.peakMs).toBeLessThan(p.setMs);
      expect(p.setMs).toBeGreaterThan(DEC_REF_MS);
      expect(p.maxElevationDeg).toBeGreaterThanOrEqual(10);
      expect(p.maxElevationDeg).toBeLessThanOrEqual(90);
      expect(p.riseAzimuthDeg).toBeGreaterThanOrEqual(0);
      expect(p.riseAzimuthDeg).toBeLessThan(360);
      expect(p.setAzimuthDeg).toBeGreaterThanOrEqual(0);
      expect(p.setAzimuthDeg).toBeLessThan(360);
      expect(p.peakRangeKm).toBeGreaterThan(300);
      expect(p.durationSec).toBe(Math.max(1, Math.round((p.setMs - p.riseMs) / 1000)));

      // A pass that can be seen at its highest point is visible, and one that is not says why there.
      if (p.observerSunAltDeg < -6 && p.satelliteSunlit) expect(['visible', 'faint']).toContain(p.visibility);
      if (p.visibility === 'daylight') expect(p.observerSunAltDeg).toBeGreaterThanOrEqual(-6);
      if (p.visibility === 'eclipsed') expect(p.satelliteSunlit).toBe(false);
    }

    // Spot-check the first 5 passes against independent satellite.js propagation.
    for (const p of passes.slice(0, 5)) {
      const peakEl = independentElevationDeg(p.noradId, lat, lon, p.peakMs);
      const riseEl = independentElevationDeg(p.noradId, lat, lon, p.riseMs);
      const setEl = independentElevationDeg(p.noradId, lat, lon, p.setMs);
      expect(Math.abs(peakEl - p.maxElevationDeg)).toBeLessThan(0.15);
      expect(Math.abs(riseEl - 5)).toBeLessThan(0.5);
      expect(Math.abs(setEl - 5)).toBeLessThan(0.5);
      expect(peakEl).toBeGreaterThanOrEqual(independentElevationDeg(p.noradId, lat, lon, p.peakMs - 30_000));
      expect(peakEl).toBeGreaterThanOrEqual(independentElevationDeg(p.noradId, lat, lon, p.peakMs + 30_000));
    }
  });

  it('delivers polar SSO passes at Svalbard without including unreachable low-inclination spacecraft', () => {
    const passes = predictSatellitePasses(78.2232, 15.6267, DEC_REF_MS);
    expect(passes.length).toBeGreaterThanOrEqual(4);
    expect(passes.every((p) => p.regime === 'SSO')).toBe(true);
    expect(passes.some((p) => p.noradId === 20580 || p.noradId === 48274 || p.noradId === 25544)).toBe(false);
  });

  it('marks all passes as daylight during Antarctic 24-hour polar day (McMurdo in December)', () => {
    const passes = predictSatellitePasses(-77.8419, 166.6863, DEC_REF_MS);
    expect(passes.length).toBeGreaterThanOrEqual(4);
    expect(passes.every((p) => p.visibility === 'daylight')).toBe(true);
  });

  it('keeps an already in-progress pass when queried mid-pass and drops it once it sets', () => {
    const lat = 48.8566;
    const lon = 2.3522;
    const initial = predictSatellitePasses(lat, lon, DEC_REF_MS);
    const target = initial[0];
    expect(target).toBeDefined();

    const midPass = predictSatellitePasses(lat, lon, target.peakMs);
    const active = midPass.find((p) => p.noradId === target.noradId && Math.abs(p.peakMs - target.peakMs) < 5_000);
    expect(active).toBeDefined();
    expect(active!.riseMs).toBeLessThanOrEqual(target.peakMs);
    expect(active!.setMs).toBeGreaterThan(target.peakMs);
    expect(Math.abs(active!.riseMs - target.riseMs)).toBeLessThan(3_000);

    const afterPass = predictSatellitePasses(lat, lon, target.setMs + 5_000);
    expect(afterPass.some((p) => p.noradId === target.noradId && Math.abs(p.peakMs - target.peakMs) < 5_000)).toBe(
      false,
    );
  });

  it('lists every pass of the next 24 hours, also where there are more than 24', () => {
    const tromso = [69.6496, 18.956] as const;
    const passes = predictSatellitePasses(...tromso, NEW_YEAR_MS);
    expect(passes.length).toBeGreaterThan(30);
    // Hour by hour, the same passes come up: none is missing from the day's list.
    const hourly = Array.from({ length: 24 }, (_, hour) =>
      predictSatellitePasses(...tromso, NEW_YEAR_MS + hour * MS_PER_HOUR, undefined, { windowHours: 1 }),
    ).flat();
    const found = (p: SatellitePass) => passes.some((q) => q.noradId === p.noradId && Math.abs(q.peakMs - p.peakMs) < 5_000);
    expect(hourly.filter((p) => !found(p))).toEqual([]);
  });

  it('follows the last pass of a forecast to its highest point, past the end of the window', () => {
    const reykjavik = [64.1466, -21.9426] as const;
    const day = predictSatellitePasses(...reykjavik, NEW_YEAR_MS, undefined, { windowHours: 30 });
    let checked = 0;
    for (const pass of day.filter((p) => p.riseMs > NEW_YEAR_MS + 2 * MS_PER_HOUR)) {
      // A one-hour forecast that ends half a minute after this pass comes up.
      const cut = predictSatellitePasses(...reykjavik, pass.riseMs + 30_000 - MS_PER_HOUR, undefined, { windowHours: 1 });
      const same = cut.find((p) => p.noradId === pass.noradId && Math.abs(p.riseMs - pass.riseMs) < 5_000);
      expect(same?.maxElevationDeg, `${pass.shortName} at ${new Date(pass.riseMs).toISOString()}`).toBeCloseTo(pass.maxElevationDeg, 0);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('calls a pass visible when it can be seen for part of the way, and says when to look', () => {
    // Austin before dawn on 3 January 2027. By NASA's trajectory the ISS is in Earth's shadow at 11:54:00 UTC, 64° up
    // near its highest, sunlit at 11:54:30, 63° up, and still sunlit at 11:57:30, 10° up.
    const from = Date.parse('2027-01-03T06:00:00Z');
    const pass = predictSatellitePasses(30.2672, -97.7431, from).find(
      (p) => p.noradId === 25544 && Math.abs(p.peakMs - Date.parse('2027-01-03T11:54:00Z')) < 60_000,
    );
    expect(pass).toMatchObject({ visibility: 'visible', satelliteSunlit: false, isRough: false });
    const span = pass!.seenSpan!;
    expect(Math.abs(span.startMs - Date.parse('2027-01-03T11:54:15Z'))).toBeLessThan(30_000);
    expect(Math.abs(span.endMs - Date.parse('2027-01-03T11:57:30Z'))).toBeLessThan(30_000);
    expect(span.maxElevationDeg).toBeGreaterThan(58);
    expect(span.maxElevationDeg).toBeLessThan(pass!.maxElevationDeg);
    expect(formatSeenSpan(span, 'America/Chicago')).toBe(`05:54–05:57, up to ${Math.round(span.maxElevationDeg)}°`);
    expect(formatSeenSpan({ ...span, endMs: span.startMs }, null)).toBe(`11:54 UTC, up to ${Math.round(span.maxElevationDeg)}°`);
  });

  it('never calls NOAA-20 or Sentinel-2A visible, as they are too dim for the naked eye', () => {
    // Cape Town's summer nights: satellites 800 km up stay in sunlight while the sky below is dark.
    const passes = predictSatellitePasses(-33.9249, 18.4241, NEW_YEAR_MS);
    const dim = passes.filter((p) => p.noradId === 43013 || p.noradId === 40697);
    expect(dim.some((p) => p.visibility === 'faint')).toBe(true);
    expect(dim.some((p) => p.visibility === 'visible')).toBe(false);
    expect(passes.some((p) => p.visibility === 'faint' && !dim.includes(p))).toBe(false);
  });

  it('marks the times as rough when the date is far from the orbit data', () => {
    const roughness = (iso: string) => new Set(predictSatellitePasses(48.8566, 2.3522, Date.parse(iso)).map((p) => p.isRough));
    expect(roughness('2027-01-02T00:00:00Z')).toEqual(new Set([false]));
    expect(roughness('2027-08-02T00:00:00Z')).toEqual(new Set([true]));
    expect(roughness('2026-03-20T00:00:00Z')).toEqual(new Set([true]));
  });

  it('handles frozen test dates, wrapped longitudes, and invalid coordinates safely', () => {
    expect(predictSatellitePasses(NaN, 0, DEC_REF_MS)).toEqual([]);
    expect(predictSatellitePasses(0, Infinity, DEC_REF_MS)).toEqual([]);
    expect(predictSatellitePasses(95, 0, DEC_REF_MS)).toEqual([]);
    expect(predictSatellitePasses(-91, 0, DEC_REF_MS)).toEqual([]);
    expect(predictSatellitePasses(0, 0, NaN)).toEqual([]);

    const wrapped = predictSatellitePasses(35.68, 139.65 + 360, DEC_REF_MS, undefined, { maxPasses: 6 });
    const base = predictSatellitePasses(35.68, 139.65, DEC_REF_MS, undefined, { maxPasses: 6 });
    expect(wrapped).toEqual(base);

    const marchPasses = predictSatellitePasses(48.8566, 2.3522, MAR_REF_MS);
    expect(marchPasses.length).toBeGreaterThanOrEqual(4);
  });
});

describe('selectDisplayPasses and pass UI formatters', () => {
  const makePass = (overrides: Partial<SatellitePass> & Pick<SatellitePass, 'noradId' | 'shortName' | 'riseMs'>): SatellitePass => ({
    name: overrides.shortName,
    regime: 'SSO',
    color: '#34d399',
    peakMs: overrides.riseMs + 180_000,
    setMs: overrides.riseMs + 360_000,
    maxElevationDeg: 45,
    riseAzimuthDeg: 210,
    peakAzimuthDeg: 140,
    setAzimuthDeg: 45,
    peakRangeKm: 650,
    durationSec: 360,
    visibility: 'daylight',
    seenSpan: null,
    isRough: false,
    satelliteSunlit: true,
    observerSunAltDeg: 25,
    ...overrides,
  });

  it('surfaces active, visible, and featured crewed passes in All mode and filters cleanly in Visible mode', () => {
    const now = Date.parse('2026-12-27T12:00:00Z');
    const passes: SatellitePass[] = [
      makePass({ noradId: 25994, shortName: 'Terra', riseMs: now - 400_000, setMs: now - 40_000 }), // already ended
      makePass({ noradId: 27424, shortName: 'Aqua', riseMs: now - 60_000, setMs: now + 300_000 }), // overhead now
      makePass({ noradId: 43013, shortName: 'NOAA-20', riseMs: now + 600_000 }),
      makePass({ noradId: 40697, shortName: 'Sentinel-2A', riseMs: now + 1_200_000 }),
      makePass({ noradId: 25994, shortName: 'Terra', riseMs: now + 1_800_000 }),
      makePass({ noradId: 25544, shortName: 'ISS', regime: 'LEO', riseMs: now + 3_600_000, visibility: 'visible', observerSunAltDeg: -14 }),
      makePass({ noradId: 48274, shortName: 'Tiangong', regime: 'LEO', riseMs: now + 7_200_000, visibility: 'visible', observerSunAltDeg: -16 }),
    ];

    const all = selectDisplayPasses(passes, { visibleOnly: false, limit: 4, nowMs: now });
    expect(all).toHaveLength(4);
    expect(all.some((p) => p.setMs <= now)).toBe(false);
    expect(all[0].shortName).toBe('Aqua'); // overhead now comes first chronologically
    expect(all.some((p) => p.noradId === 25544 && p.visibility === 'visible')).toBe(true); // ISS visible surfaced
    // Sorted chronologically
    for (let i = 1; i < all.length; i++) {
      expect(all[i].riseMs).toBeGreaterThanOrEqual(all[i - 1].riseMs);
    }

    const visible = selectDisplayPasses(passes, { visibleOnly: true, limit: 4, nowMs: now });
    expect(visible.map((p) => p.shortName)).toEqual(['ISS', 'Tiangong']);
  });

  it('gives the brightest spacecraft the rows when more can be seen than fit', () => {
    const now = Date.parse('2026-12-27T12:00:00Z');
    const visibleIn = (noradId: number, shortName: string, hours: number) =>
      makePass({ noradId, shortName, riseMs: now + hours * MS_PER_HOUR, visibility: 'visible' });
    const passes = [
      visibleIn(25994, 'Terra', 1),
      visibleIn(27424, 'Aqua', 2),
      visibleIn(25994, 'Terra', 3),
      visibleIn(25544, 'ISS', 4),
      visibleIn(20580, 'Hubble', 5),
      visibleIn(48274, 'Tiangong', 6),
    ];
    const rows = selectDisplayPasses(passes, { visibleOnly: true, limit: 4, nowMs: now });
    expect(rows.map((p) => p.shortName)).toEqual(['Terra', 'ISS', 'Hubble', 'Tiangong']);
  });

  it('formats pass start times, countdowns, durations, and 10-minute prediction buckets', () => {
    const ref = Date.parse('2026-12-27T12:00:00Z');
    expect(formatPassStartTime(Date.parse('2026-12-27T14:35:00Z'), ref, 'UTC')).toBe('14:35');
    expect(formatPassStartTime(Date.parse('2026-12-28T05:14:00Z'), ref, 'UTC')).toBe('Tmrw 05:14');
    expect(formatPassStartTime(Date.parse('2026-12-27T14:35:00Z'), ref, null)).toBe('14:35 UTC');
    expect(formatPassStartTime(Date.parse('2026-12-27T14:35:00Z'), ref, 'Invalid/Zone')).toBe('14:35 UTC');

    expect(formatPassCountdown(ref - 60_000, ref + 240_000, ref)).toBe('Overhead now');
    expect(formatPassCountdown(ref - 400_000, ref - 10_000, ref)).toBe('Passed');
    expect(formatPassCountdown(ref + 14 * 60_000, ref + 20 * 60_000, ref)).toBe('in 14m');
    expect(formatPassCountdown(ref + 120 * 60_000, ref + 126 * 60_000, ref)).toBe('in 2h');
    expect(formatPassCountdown(ref + 200 * 60_000, ref + 206 * 60_000, ref)).toBe('in 3h 20m');

    expect(formatPassDuration(30)).toBe('<1m');
    expect(formatPassDuration(360)).toBe('6m');
    expect(formatPassDuration(0)).toBe('—');

    expect(passPredictionBucket(Date.parse('2026-12-27T12:09:59Z'))).toBe(Date.parse('2026-12-27T12:00:00Z'));
    expect(passPredictionBucket(Date.parse('2026-12-27T12:10:00Z'))).toBe(Date.parse('2026-12-27T12:10:00Z'));
  });

  it('reuses cached Intl.DateTimeFormat instances across repeated formatPassStartTime calls', () => {
    const OrigDateTimeFormat = Intl.DateTimeFormat;
    let calls = 0;
    const SpyDateTimeFormat = new Proxy(OrigDateTimeFormat, {
      construct(target, args) {
        calls++;
        return Reflect.construct(target, args, OrigDateTimeFormat);
      },
    });
    Object.defineProperty(Intl, 'DateTimeFormat', {
      value: SpyDateTimeFormat,
      writable: true,
      configurable: true,
    });

    try {
      const ref = Date.parse('2026-12-27T12:00:00Z'); // 21:00 JST on Sun Dec 27
      for (let i = 0; i < 4; i++) {
        expect(formatPassStartTime(Date.parse('2026-12-27T14:35:00Z'), ref, 'Asia/Tokyo')).toBe('23:35');
        expect(formatPassStartTime(Date.parse('2026-12-28T05:14:00Z'), ref, 'Asia/Tokyo')).toBe('Tmrw 14:14');
        expect(formatPassStartTime(Date.parse('2026-12-29T05:14:00Z'), ref, 'Asia/Tokyo')).toBe('Tue 14:14');
      }
      // 12 formatted calls across same-day, tomorrow, and 2-days-out construct at most 3 formatters total
      expect(calls).toBeLessThanOrEqual(3);

      const beforeInvalid = calls;
      for (let i = 0; i < 5; i++) {
        expect(formatPassStartTime(Date.parse('2026-12-27T14:35:00Z'), ref, 'Invalid/NeverCachedZone')).toBe(
          '14:35 UTC',
        );
      }
      // Negative caching prevents repeated ICU exceptions on subsequent invalid-zone calls (1 failed probe + cached UTC)
      expect(calls - beforeInvalid).toBeLessThanOrEqual(3);
    } finally {
      Object.defineProperty(Intl, 'DateTimeFormat', {
        value: OrigDateTimeFormat,
        writable: true,
        configurable: true,
      });
    }
  });
});
