import type * as THREE from 'three';
import { findNearestLocation } from '@/data/locations';
import { normalizeLongitude, vector3ToLatLon } from './math/geo';
import type {
  ElevationProfile,
  ElevationProfileSample,
  MeasurementEndpoint,
} from '@/types/terra';

export type ElevationMetersSampler = (
  latDeg: number,
  lonDeg: number,
) => { elevationM: number; isOcean: boolean };

/** A point this close to a listed place is on it. */
const ON_PLACE_KM = 1;

/** A known height, on land when it is above the sea: the map's ocean mask is as coarse as its heights. */
function atHeight(elevationM: number, isOceanOnMap: boolean): { elevationM: number; isOcean: boolean } {
  return { elevationM, isOcean: isOceanOnMap && elevationM <= 0 };
}

/**
 * The map's heights, except on a listed place, which reads the height on its card. The map averages about 20 km,
 * so on its own it puts Everest's summit at 5,900 m.
 */
export function withListedHeights(sampleElevation: ElevationMetersSampler): ElevationMetersSampler {
  return (latDeg, lonDeg) => {
    const sampled = sampleElevation(latDeg, lonDeg);
    const { location, distanceKm } = findNearestLocation(latDeg, lonDeg);
    if (distanceKm > ON_PLACE_KM || typeof location.elevationM !== 'number') return sampled;
    return atHeight(location.elevationM, sampled.isOcean);
  };
}

/**
 * Samples terrain elevation and ocean bathymetry along a 3D great-circle arc's vertices.
 * Returns `null` if the arc has fewer than 2 points or non-finite total distance.
 */
export function buildElevationProfile(
  arcPoints: readonly THREE.Vector3[],
  start: MeasurementEndpoint,
  end: MeasurementEndpoint,
  totalDistanceKm: number,
  sampleElevation: ElevationMetersSampler,
): ElevationProfile | null {
  const count = arcPoints.length;
  if (count < 2 || !Number.isFinite(totalDistanceKm) || totalDistanceKm < 0) {
    return null;
  }

  const samples: ElevationProfileSample[] = [];
  let maxSample: ElevationProfileSample | null = null;
  let minSample: ElevationProfileSample | null = null;
  let landCount = 0;

  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const { lat, lon } =
      i === 0
        ? { lat: start.lat, lon: normalizeLongitude(start.lon) }
        : i === count - 1
          ? { lat: end.lat, lon: normalizeLongitude(end.lon) }
          : vector3ToLatLon(arcPoints[i]);

    const sampled = sampleElevation(lat, lon);
    const knownM = i === 0 ? start.elevationM : i === count - 1 ? end.elevationM : undefined;
    const raw = knownM === undefined ? sampled : atHeight(knownM, sampled.isOcean);
    const elevationM = Number.isFinite(raw.elevationM) ? Math.round(raw.elevationM) || 0 : 0;
    const isOcean = Boolean(raw.isOcean);
    if (!isOcean) landCount++;

    const sample: ElevationProfileSample = {
      t,
      distanceKm: totalDistanceKm * t,
      lat,
      lon,
      elevationM,
      isOcean,
    };
    samples.push(sample);

    if (!maxSample || sample.elevationM > maxSample.elevationM) {
      maxSample = sample;
    }
    if (!minSample || sample.elevationM < minSample.elevationM) {
      minSample = sample;
    }
  }

  const landPct = Math.round((landCount / count) * 100);
  const oceanPct = 100 - landPct;
  const crossesCoast = landCount > 0 && landCount < count;

  return {
    samples,
    maxElevationSample: maxSample!,
    minElevationSample: minSample!,
    landPct,
    oceanPct,
    crossesCoast,
  };
}

/**
 * Interpolates an elevation profile sample at normalized arc progress `t` in [0, 1],
 * handling antimeridian longitude wrapping cleanly.
 */
export function interpolateProfileAt(
  profile: ElevationProfile,
  fraction: number,
): ElevationProfileSample {
  const { samples } = profile;
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const maxIdx = samples.length - 1;
  const fIdx = clamped * maxIdx;
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(maxIdx, i0 + 1);
  const frac = fIdx - i0;

  const a = samples[i0];
  const b = samples[i1];
  if (i0 === i1 || frac <= 0) return a;
  if (frac >= 1) return b;

  let dLon = b.lon - a.lon;
  if (dLon > 180) dLon -= 360;
  else if (dLon < -180) dLon += 360;

  const nearest = frac < 0.5 ? a : b;
  return {
    t: clamped,
    distanceKm: a.distanceKm + (b.distanceKm - a.distanceKm) * frac,
    lat: a.lat + (b.lat - a.lat) * frac,
    lon: normalizeLongitude(a.lon + dLon * frac),
    elevationM: Math.round(a.elevationM + (b.elevationM - a.elevationM) * frac) || 0,
    isOcean: nearest.isOcean,
  };
}

export interface ElevationChartGeometry {
  width: number;
  height: number;
  yMinM: number;
  yMaxM: number;
  seaLevelY: number;
  seaLevelRatio: number;
  polylinePoints: string;
  areaPath: string;
  maxPoint: { x: number; y: number; sample: ElevationProfileSample };
  minPoint: { x: number; y: number; sample: ElevationProfileSample };
  toCoords: (t: number, elevationM: number) => { x: number; y: number };
}

/**
 * Computes pure SVG layout geometry for an elevation & bathymetry cross-section chart.
 * Always keeps 0 m (sea level) strictly inside the vertical range so land and ocean read clearly.
 */
export function computeElevationChartGeometry(
  profile: ElevationProfile,
  width = 320,
  height = 86,
  padTop = 8,
  padBottom = 8,
): ElevationChartGeometry {
  const rawMin = profile.minElevationSample.elevationM;
  const rawMax = profile.maxElevationSample.elevationM;
  const span = Math.max(rawMax - rawMin, 600);
  const yMaxM = Math.max(200, rawMax + span * 0.14);
  const yMinM = Math.min(-200, rawMin - span * 0.14);
  const plotH = Math.max(1, height - padTop - padBottom);
  const rangeM = Math.max(1, yMaxM - yMinM);

  const toY = (meters: number): number => {
    const ratio = (yMaxM - meters) / rangeM;
    return padTop + ratio * plotH;
  };
  const toX = (t: number): number => Math.min(1, Math.max(0, t)) * width;
  const toCoords = (t: number, elevationM: number) => ({
    x: Number(toX(t).toFixed(2)),
    y: Number(toY(elevationM).toFixed(2)),
  });

  const seaLevelY = Number(toY(0).toFixed(2));
  const seaLevelRatio = Math.min(1, Math.max(0, seaLevelY / height));

  const coords = profile.samples.map((s) => toCoords(s.t, s.elevationM));
  const polylinePoints = coords.map((p) => `${p.x},${p.y}`).join(' ');

  const first = coords[0];
  const last = coords[coords.length - 1];
  const lineSegments = coords.map((p) => `L ${p.x} ${p.y}`).join(' ');
  const areaPath = `M ${first.x} ${seaLevelY} ${lineSegments} L ${last.x} ${seaLevelY} Z`;

  const maxXY = toCoords(profile.maxElevationSample.t, profile.maxElevationSample.elevationM);
  const minXY = toCoords(profile.minElevationSample.t, profile.minElevationSample.elevationM);

  return {
    width,
    height,
    yMinM,
    yMaxM,
    seaLevelY,
    seaLevelRatio,
    polylinePoints,
    areaPath,
    maxPoint: { ...maxXY, sample: profile.maxElevationSample },
    minPoint: { ...minXY, sample: profile.minElevationSample },
    toCoords,
  };
}

/** Formats signed elevation/depth in meters with explicit sign (e.g. "+4,810 m", "−4,250 m", "0 m"). */
export function formatSignedElevation(elevationM: number): string {
  if (!Number.isFinite(elevationM)) return '0 m';
  const rounded = Math.round(elevationM) || 0;
  if (rounded > 0) return `+${rounded.toLocaleString('en-US')} m`;
  if (rounded < 0) return `−${Math.abs(rounded).toLocaleString('en-US')} m`;
  return '0 m';
}
