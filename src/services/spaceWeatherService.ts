import * as THREE from 'three';
import { normalizeLongitude } from '@/engine/math/geo';
import { fetchJson } from '../../api/_lib/http.js';
import { record } from '../../api/_lib/json.js';
import {
  NOAA_KP_URL,
  NOAA_OVATION_URL,
  ovationPoint,
  ovationTimes,
  readLatestKp,
  type KpReading,
} from '../../api/_lib/spaceWeatherCore.js';

export const OVATION_WIDTH = 360;
export const OVATION_HEIGHT = 181;

const SAME_ORIGIN_API_URL = '/api/space-weather';
const REQUEST_TIMEOUT_MS = 18000;

export interface GeomagneticScaleInfo {
  code: 'Quiet' | 'Active' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5';
  label: string;
  severity: number; // 0 (Quiet) .. 6 (G5 Extreme)
}

export interface AuroraHotspot {
  lat: number;
  lon: number;
  prob: number;
}

export interface ParsedOvationGrid {
  rgba: Uint8Array;
  rawGrid: Uint8Array; // 360 * 181 raw 0..100 values for telemetry & sampling
  maxProb: number;
  northPeak: AuroraHotspot;
  southPeak: AuroraHotspot;
  /** Null when NOAA sent no usable time. */
  observationTimeIso: string | null;
  forecastTimeIso: string | null;
}

export interface LatestKpReading extends KpReading {
  scale: GeomagneticScaleInfo;
}

export interface LiveSpaceWeatherData {
  ovation: ParsedOvationGrid | null;
  kp: LatestKpReading | null;
}

/**
 * Classifies a NOAA Planetary Kp index (0..9) according to the official NOAA Space Weather Scale.
 */
export function classifyGeomagneticStorm(kp: number): GeomagneticScaleInfo {
  const safeKp = Number.isFinite(kp) ? Math.max(0, kp) : 0;
  if (safeKp >= 9) return { code: 'G5', label: 'G5 Extreme', severity: 6 };
  if (safeKp >= 8) return { code: 'G4', label: 'G4 Severe', severity: 5 };
  if (safeKp >= 7) return { code: 'G3', label: 'G3 Strong', severity: 4 };
  if (safeKp >= 6) return { code: 'G2', label: 'G2 Moderate', severity: 3 };
  if (safeKp >= 5) return { code: 'G1', label: 'G1 Minor', severity: 2 };
  if (safeKp >= 4) return { code: 'Active', label: 'Active', severity: 1 };
  return { code: 'Quiet', label: 'Quiet', severity: 0 };
}

/**
 * The newest NOAA SWPC planetary Kp reading, from NOAA's answer (object rows or legacy header+row
 * arrays) or from the route's one-row list.
 */
export function parseLatestKp(payload: unknown): LatestKpReading | null {
  const reading = readLatestKp(payload);
  return reading && { ...reading, scale: classifyGeomagneticStorm(reading.kpIndex) };
}

/**
 * Maps NOAA OVATION [lon (0..359), lat (-90..90), prob (0..100)] entries onto a
 * 360x181 equirectangular RGBA grid (flipY=false):
 * - x = (lon + 180) % 360  (texel center at lon = x - 180; shaders apply +0.5/360)
 * - y = lat + 90           (texel center at lat = y - 90; shaders apply *(180/181) + 0.5/181)
 */
export function parseOvationToGrid(payload: unknown): ParsedOvationGrid | null {
  const data = record(payload);
  const coords = data?.coordinates;
  if (!data || !Array.isArray(coords)) return null;

  const rawGrid = new Uint8Array(OVATION_WIDTH * OVATION_HEIGHT);

  for (const cell of coords) {
    const point = ovationPoint(cell);
    if (!point) continue;
    const lonRaw = Math.round(point[0]);
    const latRaw = Math.round(point[1]);
    if (latRaw < -90 || latRaw > 90) continue;

    const prob = Math.max(0, Math.min(100, Math.round(point[2])));
    const x = (((lonRaw % OVATION_WIDTH) + OVATION_WIDTH) + 180) % OVATION_WIDTH;
    const y = latRaw + 90;
    rawGrid[y * OVATION_WIDTH + x] = prob;
  }

  // Compute peaks from the finalized deduplicated rawGrid so duplicate coordinates stay consistent
  let maxProb = 0;
  let northPeak: AuroraHotspot = { lat: 68, lon: 0, prob: 0 };
  let southPeak: AuroraHotspot = { lat: -68, lon: 0, prob: 0 };
  for (let y = 0; y < OVATION_HEIGHT; y++) {
    const lat = y - 90;
    const row = y * OVATION_WIDTH;
    for (let x = 0; x < OVATION_WIDTH; x++) {
      const prob = rawGrid[row + x];
      if (prob <= 0) continue;
      if (prob > maxProb) maxProb = prob;
      const signedLon = normalizeLongitude(x - 180);
      if (lat >= 0 && prob > northPeak.prob) {
        northPeak = { lat, lon: signedLon, prob };
      } else if (lat < 0 && prob > southPeak.prob) {
        southPeak = { lat, lon: signedLon, prob };
      }
    }
  }

  // Gentle 1-pass separable 3-tap blur [0.22, 0.56, 0.22] eliminates 1-degree blocky texel edges
  // while keeping real auroral arcs sharp and geographically faithful.
  const horiz = new Float32Array(OVATION_WIDTH * OVATION_HEIGHT);
  for (let y = 0; y < OVATION_HEIGHT; y++) {
    const row = y * OVATION_WIDTH;
    for (let x = 0; x < OVATION_WIDTH; x++) {
      const xm = (x - 1 + OVATION_WIDTH) % OVATION_WIDTH;
      const xp = (x + 1) % OVATION_WIDTH;
      horiz[row + x] =
        rawGrid[row + xm] * 0.22 + rawGrid[row + x] * 0.56 + rawGrid[row + xp] * 0.22;
    }
  }

  const rgba = new Uint8Array(OVATION_WIDTH * OVATION_HEIGHT * 4);
  for (let y = 0; y < OVATION_HEIGHT; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(OVATION_HEIGHT - 1, y + 1);
    for (let x = 0; x < OVATION_WIDTH; x++) {
      const idx = y * OVATION_WIDTH + x;
      const smoothed =
        horiz[ym * OVATION_WIDTH + x] * 0.22 +
        horiz[idx] * 0.56 +
        horiz[yp * OVATION_WIDTH + x] * 0.22;

      const smoothByte = Math.max(0, Math.min(255, Math.round((smoothed / 100) * 255)));
      const rawByte = Math.max(0, Math.min(255, Math.round((rawGrid[idx] / 100) * 255)));
      const ptr = idx * 4;
      rgba[ptr] = smoothByte; // R: smoothed OVATION probability (0..1)
      rgba[ptr + 1] = rawByte; // G: raw OVATION probability (0..1)
      rgba[ptr + 2] = y >= 90 ? 255 : 0; // B: hemisphere indicator (1 = North, 0 = South)
      rgba[ptr + 3] = 255;
    }
  }

  return { rgba, rawGrid, maxProb, northPeak, southPeak, ...ovationTimes(data) };
}

/**
 * Finds the highest-probability northern auroral oval point under dark/twilight skies,
 * accounting for solar declination so northern summer midnight-sun zones are avoided.
 */
export function findNightsideNorthAuroraTarget(
  grid: ParsedOvationGrid,
  subsolarLonDeg: number,
  subsolarLatDeg = 0,
): { lat: number; lon: number; prob: number } {
  const safeSubLon = Number.isFinite(subsolarLonDeg) ? subsolarLonDeg : 0;
  const safeDecDeg = Number.isFinite(subsolarLatDeg) ? subsolarLatDeg : 0;
  const midnightLon = normalizeLongitude(safeSubLon + 180);
  const decRad = THREE.MathUtils.degToRad(safeDecDeg);
  const sinDec = Math.sin(decRad);
  const cosDec = Math.cos(decRad);

  let bestDarkScore = -1;
  let bestDark: { lat: number; lon: number; prob: number } | null = null;
  let fallbackScore = -Infinity;
  let fallbackBest: { lat: number; lon: number; prob: number } | null = null;

  // Search northern auroral zone (45°N to 84°N)
  for (let lat = 45; lat <= 84; lat++) {
    const latRad = THREE.MathUtils.degToRad(lat);
    const sinLat = Math.sin(latRad);
    const cosLat = Math.cos(latRad);
    const y = lat + 90;
    const row = y * OVATION_WIDTH;

    for (let x = 0; x < OVATION_WIDTH; x++) {
      const prob = grid.rawGrid[row + x];
      if (prob <= 0) continue;
      const lon = x - 180;
      const hourAngleRad = THREE.MathUtils.degToRad(normalizeLongitude(lon - safeSubLon));
      const sinAlt = sinLat * sinDec + cosLat * cosDec * Math.cos(hourAngleRad);

      if (sinAlt <= 0.05) {
        // Prefer genuinely dark skies (sinAlt < -0.10) over shallow twilight near horizon
        const darknessWeight = THREE.MathUtils.clamp((0.05 - sinAlt) / 0.35, 0.25, 1.0);
        const deltaLon = Math.abs(normalizeLongitude(lon - midnightLon));
        const midnightBias = 1.0 - (deltaLon / 180) * 0.15;
        const score = prob * darknessWeight * midnightBias;
        if (score > bestDarkScore) {
          bestDarkScore = score;
          bestDark = { lat, lon, prob };
        }
      } else {
        // Fallback only if every active cell is sunlit (e.g. summer polar daylight)
        const sunPenaltyScore = prob * Math.max(0.05, 1.0 - sinAlt * 1.5);
        if (sunPenaltyScore > fallbackScore) {
          fallbackScore = sunPenaltyScore;
          fallbackBest = { lat, lon, prob };
        }
      }
    }
  }

  return bestDark ?? fallbackBest ?? { lat: 66, lon: midnightLon, prob: 0 };
}

/**
 * Samples the live NOAA OVATION aurora probability (0..100%) at an arbitrary lat/lon.
 */
export function sampleOvationProbability(
  grid: ParsedOvationGrid | null,
  latDeg: number,
  lonDeg: number,
): number | null {
  if (!grid || !Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return null;
  const normLon = normalizeLongitude(lonDeg);
  const x = Math.min(OVATION_WIDTH - 1, Math.max(0, Math.round(normLon + 180) % OVATION_WIDTH));
  const y = Math.min(OVATION_HEIGHT - 1, Math.max(0, Math.round(latDeg + 90)));
  return grid.rawGrid[y * OVATION_WIDTH + x];
}

/**
 * Wraps the 360x181 RGBA OVATION grid into a WebGL2-safe THREE.DataTexture.
 */
export function createOvationDataTexture(rgba: Uint8Array): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    rgba,
    OVATION_WIDTH,
    OVATION_HEIGHT,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Live NOAA SWPC OVATION aurora grid and planetary Kp: from the compact same-origin
 * `/api/space-weather` route, with any feed the route could not read fetched straight from NOAA and
 * read by the same rules. Null when neither could be read.
 */
export async function fetchLiveSpaceWeather(): Promise<LiveSpaceWeatherData | null> {
  const route = record(await fetchJson(SAME_ORIGIN_API_URL, { timeoutMs: REQUEST_TIMEOUT_MS }));
  const routeOvation = parseOvationToGrid(route?.ovation);
  const routeKp = parseLatestKp(route?.kp);
  if (routeOvation && routeKp) return { ovation: routeOvation, kp: routeKp };

  const [ovationRaw, kpRaw] = await Promise.all([
    routeOvation ? null : fetchJson(NOAA_OVATION_URL, { timeoutMs: REQUEST_TIMEOUT_MS }),
    routeKp ? null : fetchJson(NOAA_KP_URL, { timeoutMs: REQUEST_TIMEOUT_MS }),
  ]);
  const ovation = routeOvation ?? parseOvationToGrid(ovationRaw);
  const kp = routeKp ?? parseLatestKp(kpRaw);
  return ovation || kp ? { ovation, kp } : null;
}
