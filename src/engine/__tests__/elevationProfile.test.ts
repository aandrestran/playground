import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildElevationProfile,
  computeElevationChartGeometry,
  formatSignedElevation,
  interpolateProfileAt,
  withListedHeights,
  type ElevationMetersSampler,
} from '@/engine/elevationProfile';
import { getLocationById } from '@/data/locations';
import { haversineDistanceKm, slerpGreatCirclePoints } from '@/engine/math/geo';
import { MeasurementLayer } from '@/engine/MeasurementLayer';
import { ElevationProfileChart } from '@/ui/ElevationProfileChart';

describe('geodesic elevation and bathymetry profile', () => {
  it('samples mixed mountain and ocean arcs with exact endpoints, extrema, and land/ocean split', () => {
    const start = { lat: -12.05, lon: -77.04, label: 'Lima' };
    const end = { lat: -22.91, lon: -43.17, label: 'Rio' };
    const arc = slerpGreatCirclePoints(start.lat, start.lon, end.lat, end.lon, 64, 1.01);
    const totalKm = haversineDistanceKm(start.lat, start.lon, end.lat, end.lon);

    // Synthetic Andean cordillera peak near lon -70° and Atlantic trench east of -46°
    const sampler: ElevationMetersSampler = (_lat, lon) => {
      if (lon < -66 && lon > -74) {
        const ridge = 1 - Math.abs(lon + 70) / 4;
        return { elevationM: Math.round(800 + ridge * 4700), isOcean: false };
      }
      if (lon > -46) {
        return { elevationM: -3800, isOcean: true };
      }
      return { elevationM: 420, isOcean: false };
    };

    const profile = buildElevationProfile(arc, start, end, totalKm, sampler);
    expect(profile).not.toBeNull();
    expect(profile!.samples).toHaveLength(65);
    expect(profile!.samples[0].t).toBe(0);
    expect(profile!.samples[0].distanceKm).toBe(0);
    expect(profile!.samples[0].lat).toBe(start.lat);
    expect(profile!.samples[0].lon).toBeCloseTo(start.lon, 6);
    expect(profile!.samples[64].t).toBe(1);
    expect(profile!.samples[64].distanceKm).toBeCloseTo(totalKm, 6);
    expect(profile!.samples[64].lat).toBe(end.lat);
    expect(profile!.samples[64].lon).toBeCloseTo(end.lon, 6);

    expect(profile!.maxElevationSample.elevationM).toBeGreaterThan(4500);
    expect(profile!.minElevationSample.elevationM).toBe(-3800);
    expect(profile!.landPct + profile!.oceanPct).toBe(100);
    expect(profile!.landPct).toBeGreaterThan(50);
    expect(profile!.oceanPct).toBeGreaterThan(0);
    expect(profile!.crossesCoast).toBe(true);
  });

  it('starts and ends a route at the height on a listed place’s own card, and reads the map in between', () => {
    const everest = getLocationById('everest')!;
    const trench = getLocationById('mariana-trench')!;
    const layer = new MeasurementLayer();
    // The map averages 20 km and stops at 6,400 m and -8,000 m, so it can show neither place as it is.
    const map: ElevationMetersSampler = (_lat, lon) =>
      lon < 120 ? { elevationM: 5200, isOcean: false } : { elevationM: -7900, isOcean: true };
    layer.syncTerrainRelief(true, 0.018, () => 0, withListedHeights(map));
    layer.setStart({ lat: everest.lat, lon: everest.lon });
    layer.setEnd({ lat: trench.lat, lon: trench.lon });

    const profile = layer.getTelemetry()!.elevationProfile!;
    expect(profile.maxElevationSample).toMatchObject({ t: 0, elevationM: 8849, isOcean: false });
    expect(profile.minElevationSample).toMatchObject({ t: 1, elevationM: -10984, isOcean: true });
    expect(new Set(profile.samples.slice(1, -1).map((s) => s.elevationM))).toEqual(new Set([5200, -7900]));
    layer.dispose();
  });

  it('keeps the height of the card a route starts from, and calls a point above the sea land', () => {
    // K2 is no listed place: its height comes from the search. The map has Cape Town's shore as ocean.
    const k2 = { lat: 35.8808, lon: 76.5155, label: 'K2', elevationM: 8611 };
    const capeTown = getLocationById('cape-town')!;
    const layer = new MeasurementLayer();
    layer.syncTerrainRelief(true, 0.018, () => 0, withListedHeights(() => ({ elevationM: -14, isOcean: true })));
    layer.setStart(k2);
    layer.setEnd({ lat: capeTown.lat, lon: capeTown.lon });
    const { samples } = layer.getTelemetry()!.elevationProfile!;
    expect(samples[0]).toMatchObject({ elevationM: 8611, isOcean: false });
    expect(samples[1]).toMatchObject({ elevationM: -14, isOcean: true });
    expect(samples[samples.length - 1]).toMatchObject({ elevationM: capeTown.elevationM, isOcean: false });
    layer.dispose();
  });

  it('classifies all-land and all-ocean routes without coastline crossings', () => {
    const start = { lat: 27.7, lon: 85.3 };
    const end = { lat: 29.65, lon: 91.1 };
    const arc = slerpGreatCirclePoints(start.lat, start.lon, end.lat, end.lon, 16, 1.01);
    const totalKm = haversineDistanceKm(start.lat, start.lon, end.lat, end.lon);

    const landOnly = buildElevationProfile(arc, start, end, totalKm, () => ({
      elevationM: 4200,
      isOcean: false,
    }))!;
    expect(landOnly.landPct).toBe(100);
    expect(landOnly.oceanPct).toBe(0);
    expect(landOnly.crossesCoast).toBe(false);

    const oceanOnly = buildElevationProfile(arc, start, end, totalKm, () => ({
      elevationM: -5200,
      isOcean: true,
    }))!;
    expect(oceanOnly.landPct).toBe(0);
    expect(oceanOnly.oceanPct).toBe(100);
    expect(oceanOnly.crossesCoast).toBe(false);
  });

  it('returns null for degenerate arcs and sanitizes non-finite elevations', () => {
    const start = { lat: 0, lon: 0 };
    const end = { lat: 0, lon: 10 };
    expect(buildElevationProfile([], start, end, 100, () => ({ elevationM: 0, isOcean: false }))).toBeNull();
    const arc = slerpGreatCirclePoints(0, 0, 0, 10, 4, 1.01);
    expect(buildElevationProfile(arc, start, end, Number.NaN, () => ({ elevationM: 0, isOcean: false }))).toBeNull();

    const sanitized = buildElevationProfile(arc, start, end, 1000, () => ({
      elevationM: Number.NaN,
      isOcean: false,
    }))!;
    expect(sanitized.samples.every((s) => s.elevationM === 0)).toBe(true);
  });

  it('interpolates profiles accurately including across the ±180° antimeridian', () => {
    const start = { lat: 20, lon: 176 };
    const end = { lat: 20, lon: -176 };
    const arc = slerpGreatCirclePoints(start.lat, start.lon, end.lat, end.lon, 8, 1.01);
    const totalKm = haversineDistanceKm(start.lat, start.lon, end.lat, end.lon);

    const profile = buildElevationProfile(arc, start, end, totalKm, (_lat, lon) => ({
      elevationM: lon > 0 ? 1000 : -3000,
      isOcean: lon <= 0,
    }))!;

    const mid = interpolateProfileAt(profile, 0.5);
    expect(mid.distanceKm).toBeCloseTo(totalKm * 0.5, 2);
    expect(Math.abs(mid.lon)).toBeGreaterThan(178); // stays near 180°, never jumps through 0°

    // Clamping outside [0, 1] and NaN
    expect(interpolateProfileAt(profile, -0.5).t).toBe(0);
    expect(interpolateProfileAt(profile, 1.5).t).toBe(1);
    expect(interpolateProfileAt(profile, Number.NaN).t).toBe(0);
  });

  it('computes SVG chart geometry with sea level inside viewport for mountain, ocean, and mixed profiles', () => {
    const start = { lat: 0, lon: 0 };
    const end = { lat: 0, lon: 20 };
    const arc = slerpGreatCirclePoints(start.lat, start.lon, end.lat, end.lon, 10, 1.01);

    for (const elevations of [
      () => ({ elevationM: 5200, isOcean: false }),
      () => ({ elevationM: -6400, isOcean: true }),
      (_lat: number, lon: number) => ({ elevationM: lon < 10 ? 3200 : -4100, isOcean: lon >= 10 }),
    ]) {
      const profile = buildElevationProfile(arc, start, end, 2200, elevations)!;
      const geom = computeElevationChartGeometry(profile, 320, 84, 8, 8);
      expect(geom.seaLevelY).toBeGreaterThan(0);
      expect(geom.seaLevelY).toBeLessThan(84);
      expect(geom.seaLevelRatio).toBeGreaterThan(0);
      expect(geom.seaLevelRatio).toBeLessThan(1);
      expect(geom.maxPoint.y).toBeLessThanOrEqual(geom.minPoint.y);
      expect(geom.polylinePoints.split(' ')).toHaveLength(11);
      expect(geom.areaPath.startsWith('M ')).toBe(true);
      expect(geom.areaPath.endsWith(' Z')).toBe(true);
    }
  });

  it('formats signed elevations consistently', () => {
    expect(formatSignedElevation(4810)).toBe('+4,810 m');
    expect(formatSignedElevation(-4250)).toBe('−4,250 m');
    expect(formatSignedElevation(0)).toBe('0 m');
    expect(formatSignedElevation(-0)).toBe('0 m');
    expect(formatSignedElevation(Number.NaN)).toBe('0 m');
  });

  it('populates MeasurementLayer telemetry with elevationProfile and handles 3D cursor scrubbing', () => {
    const layer = new MeasurementLayer();
    layer.syncTerrainRelief(
      true,
      0.018,
      () => 0.1,
      (_lat, lon) => ({ elevationM: lon > 0 ? 1800 : -2400, isOcean: lon <= 0 }),
    );
    layer.setStart({ lat: 35.68, lon: 139.65, label: 'Tokyo' });
    expect(layer.getTelemetry()?.elevationProfile).toBeNull();

    layer.setEnd({ lat: 37.77, lon: -122.42, label: 'San Francisco' });
    const tel = layer.getTelemetry();
    expect(tel?.elevationProfile).not.toBeNull();
    expect(tel!.elevationProfile!.samples).toHaveLength(97);
    expect(tel!.elevationProfile!.maxElevationSample.elevationM).toBe(1800);
    expect(tel!.elevationProfile!.minElevationSample.elevationM).toBe(-2400);

    // Scrubbing updates cursor visuals without throwing, and clear resets telemetry
    layer.setCursor(0.5);
    layer.update(1.0, 2.2);
    layer.setCursor(null);
    layer.clear();
    expect(layer.getTelemetry()).toBeNull();
    layer.dispose();
  });

  it('renders ElevationProfileChart SSR markup with datum, split, and extrema labels', () => {
    const start = { lat: -12.05, lon: -77.04 };
    const end = { lat: -22.91, lon: -43.17 };
    const arc = slerpGreatCirclePoints(start.lat, start.lon, end.lat, end.lon, 16, 1.01);
    const profile = buildElevationProfile(arc, start, end, 3770, (_lat, lon) => ({
      elevationM: lon < -60 ? 4820 : -3450,
      isOcean: lon >= -60,
    }))!;

    const html = renderToStaticMarkup(createElement(ElevationProfileChart, { profile }));
    expect(html).toContain('id="measure-elevation-profile"');
    expect(html).toContain('id="measure-elevation-svg"');
    expect(html).toContain('0m');
    expect(html).toContain('Peak +4,820 m');
    expect(html).toContain('Depth −3,450 m');
    expect(html).toContain('Land ');
    expect(html).toContain('Ocean ');
  });
});
