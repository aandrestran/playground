import { describe, expect, it } from 'vitest';
import {
  classifyGeomagneticStorm,
  findNightsideNorthAuroraTarget,
  OVATION_WIDTH,
  parseLatestKp,
  parseOvationToGrid,
  sampleOvationProbability,
} from '@/services/spaceWeatherService';

describe('spaceWeatherService', () => {
  it('classifies NOAA Planetary Kp geomagnetic storm scales accurately', () => {
    expect(classifyGeomagneticStorm(0.67)).toEqual({ code: 'Quiet', label: 'Quiet', severity: 0 });
    expect(classifyGeomagneticStorm(4.33)).toEqual({ code: 'Active', label: 'Active', severity: 1 });
    expect(classifyGeomagneticStorm(5.0)).toEqual({ code: 'G1', label: 'G1 Minor', severity: 2 });
    expect(classifyGeomagneticStorm(6.67)).toEqual({ code: 'G2', label: 'G2 Moderate', severity: 3 });
    expect(classifyGeomagneticStorm(7.33)).toEqual({ code: 'G3', label: 'G3 Strong', severity: 4 });
    expect(classifyGeomagneticStorm(8.0)).toEqual({ code: 'G4', label: 'G4 Severe', severity: 5 });
    expect(classifyGeomagneticStorm(9.0)).toEqual({ code: 'G5', label: 'G5 Extreme', severity: 6 });
  });

  it('parses latest Kp reading from NOAA SWPC object-array and legacy row-array payloads', () => {
    const objectPayload = [
      { time_tag: '2026-12-13T15:00:00', Kp: 1.33, a_running: 5, station_count: 8 },
      { time_tag: '2026-12-13T18:00:00', Kp: 0.67, a_running: 3, station_count: 8 },
    ];
    const parsedObj = parseLatestKp(objectPayload);
    expect(parsedObj).not.toBeNull();
    expect(parsedObj?.kpIndex).toBeCloseTo(0.67, 2);
    expect(parsedObj?.scale.code).toBe('Quiet');
    expect(parsedObj?.timeTagIso).toBe('2026-12-13T18:00:00.000Z');

    const legacyPayload = [
      ['time_tag', 'Kp', 'a_running', 'station_count'],
      ['2026-12-13 21:00:00.000', '5.33', '48', '8'],
    ];
    const parsedLegacy = parseLatestKp(legacyPayload);
    expect(parsedLegacy).not.toBeNull();
    expect(parsedLegacy?.kpIndex).toBeCloseTo(5.33, 2);
    expect(parsedLegacy?.scale.code).toBe('G1');
  });

  it('reads kp_index from NOAA 1-minute Kp rows whose kp field is a letter code', () => {
    const parsed = parseLatestKp([
      { time_tag: '2026-12-13T20:59:00', kp_index: 4, estimated_kp: 4.33, kp: '4P' },
      { time_tag: '2026-12-13T21:00:00', kp_index: 5, estimated_kp: 5.33, kp: '5P' },
    ]);
    expect(parsed?.kpIndex).toBe(5);
    expect(parsed?.scale.code).toBe('G1');
    expect(parsed?.timeTagIso).toBe('2026-12-13T21:00:00.000Z');
  });

  it('maps NOAA OVATION [lon, lat, aurora] coordinates onto the exact Three.js equirectangular grid', () => {
    const mockPayload = {
      'Observation Time': '2026-12-13T22:22:00Z',
      'Forecast Time': '2026-12-13T23:35:00Z',
      coordinates: [
        [0, 69, 42], // Prime Meridian, 69°N -> x = 180, y = 159
        [180, 68, 15], // Antimeridian, 68°N -> x = 0, y = 158
        [270, 65, 28], // 90°W (-90°), 65°N -> x = 90, y = 155
        [15, -72, 33], // 15°E, 72°S -> x = 195, y = 18
      ],
    };

    const grid = parseOvationToGrid(mockPayload);
    expect(grid).not.toBeNull();
    if (!grid) return;

    expect(grid.maxProb).toBe(42);
    expect(grid.northPeak).toEqual({ lat: 69, lon: 0, prob: 42 });
    expect(grid.southPeak).toEqual({ lat: -72, lon: 15, prob: 33 });

    // Exact grid index verification
    expect(grid.rawGrid[159 * OVATION_WIDTH + 180]).toBe(42);
    expect(grid.rawGrid[158 * OVATION_WIDTH + 0]).toBe(15);
    expect(grid.rawGrid[155 * OVATION_WIDTH + 90]).toBe(28);
    expect(grid.rawGrid[18 * OVATION_WIDTH + 195]).toBe(33);

    // Direct coordinate sampling helper
    expect(sampleOvationProbability(grid, 69, 0)).toBe(42);
    expect(sampleOvationProbability(grid, 65, -90)).toBe(28);
    expect(sampleOvationProbability(grid, -72, 15)).toBe(33);
    expect(sampleOvationProbability(grid, 0, 0)).toBe(0);
  });

  it('targets the night-side northern aurora hotspot rather than a sunlit peak, including at June solstice', () => {
    // Sun over 160°W (-160°), so midnight meridian is around +20°E (Scandinavia)
    const mockPayload = {
      'Observation Time': '2026-12-13T22:22:00Z',
      'Forecast Time': '2026-12-13T23:35:00Z',
      coordinates: [
        [200, 70, 90], // -160°W (high noon / sunlit side!)
        [18, 69, 30], // +18°E (midnight / dark side over Tromsø!)
      ],
    };

    const grid = parseOvationToGrid(mockPayload)!;
    const target = findNightsideNorthAuroraTarget(grid, -160, -23.2);
    expect(target.lat).toBe(69);
    expect(target.lon).toBe(18);
    expect(target.prob).toBe(30);

    // At June solstice (subsolarLat = +23.44°), 72°N at local midnight is in midnight sun (sinSolar > 0),
    // whereas 55°N at local midnight is genuinely dark (sinSolar < 0) and should be preferred.
    const solsticeGrid = parseOvationToGrid({
      'Observation Time': '2026-06-21T00:00:00Z',
      'Forecast Time': '2026-06-21T01:00:00Z',
      coordinates: [
        [0, 74, 48], // Midnight meridian at 74°N -> sunlit during June solstice!
        [0, 55, 36], // Midnight meridian at 55°N -> dark during June solstice!
      ],
    })!;
    const solsticeTarget = findNightsideNorthAuroraTarget(solsticeGrid, 180, 23.44);
    expect(solsticeTarget.lat).toBe(55);
    expect(solsticeTarget.lon).toBe(0);
    expect(solsticeTarget.prob).toBe(36);
  });

  it('rejects null/blank/out-of-range Kp entries and recomputes OVATION peaks from finalized rawGrid', () => {
    const noisyKp = [
      { time_tag: '2026-12-13T12:00:00Z', Kp: 2.67 },
      { time_tag: '2026-12-13T15:00:00Z', Kp: null },
      { time_tag: '2026-12-13T18:00:00Z', Kp: '' },
      { time_tag: '2026-12-13T21:00:00Z', Kp: 99 },
    ];
    const parsed = parseLatestKp(noisyKp);
    expect(parsed).not.toBeNull();
    expect(parsed?.kpIndex).toBeCloseTo(2.67, 2);
    expect(parsed?.timeTagIso).toBe('2026-12-13T12:00:00.000Z');

    // Duplicate cell overwrite: later lower value overwrites earlier 95 -> peak must reflect finalized grid (20)
    const dupGrid = parseOvationToGrid({
      'Observation Time': '2026-12-13T22:22:00Z',
      'Forecast Time': '2026-12-13T23:35:00Z',
      coordinates: [
        [10, 68, 95],
        [10, 68, 20],
        [25, 66, 40],
      ],
    })!;
    expect(dupGrid.maxProb).toBe(40);
    expect(dupGrid.northPeak).toEqual({ lat: 66, lon: 25, prob: 40 });
    expect(sampleOvationProbability(dupGrid, Number.NaN, 10)).toBeNull();
  });
});
