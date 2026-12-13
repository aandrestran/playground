import * as THREE from 'three';
import { normalizeLongitude } from '@/engine/math/geo';

export const OVATION_WIDTH = 360;
export const OVATION_HEIGHT = 181;

const NOAA_OVATION_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const NOAA_KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';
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
  observationTimeIso: string;
  forecastTimeIso: string;
}

export interface LatestKpReading {
  kpIndex: number;
  timeTagIso: string;
  scale: GeomagneticScaleInfo;
}

export interface LiveSpaceWeatherData {
  ovation: ParsedOvationGrid | null;
  kp: LatestKpReading | null;
  fetchedAtIso: string;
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
 * Parses NOAA SWPC Planetary Kp JSON (supports both modern object arrays and legacy header+row arrays).
 */
export function parseLatestKp(payload: unknown): LatestKpReading | null {
  if (!Array.isArray(payload) || payload.length === 0) return null;

  for (let i = payload.length - 1; i >= 0; i--) {
    const entry = payload[i];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>;
      const rawKp = rec.Kp ?? rec.kp ?? rec.kp_index;
      const kpNum = typeof rawKp === 'number' ? rawKp : Number(rawKp);
      if (Number.isFinite(kpNum)) {
        const rawTime = typeof rec.time_tag === 'string' ? rec.time_tag : new Date().toISOString();
        const timeTagIso = rawTime.endsWith('Z') ? rawTime : `${rawTime.replace(' ', 'T')}Z`;
        return {
          kpIndex: Math.max(0, Math.min(9, kpNum)),
          timeTagIso,
          scale: classifyGeomagneticStorm(kpNum),
        };
      }
    } else if (Array.isArray(entry) && entry.length >= 2) {
      const kpNum = Number(entry[1]);
      if (Number.isFinite(kpNum)) {
        const rawTime = typeof entry[0] === 'string' ? entry[0] : new Date().toISOString();
        const timeTagIso = rawTime.endsWith('Z') ? rawTime : `${rawTime.replace(' ', 'T')}Z`;
        return {
          kpIndex: Math.max(0, Math.min(9, kpNum)),
          timeTagIso,
          scale: classifyGeomagneticStorm(kpNum),
        };
      }
    }
  }

  return null;
}

/**
 * Maps NOAA OVATION [lon (0..359), lat (-90..90), prob (0..100)] entries onto a
 * 360x181 equirectangular RGBA grid matching Three.js SphereGeometry UV layout:
 * - x = (lon + 180) % 360  (x=0 is -180°, x=180 is 0° Prime Meridian)
 * - y = lat + 90           (y=0 is -90°S, y=180 is +90°N; flipY=false)
 */
export function parseOvationToGrid(payload: unknown): ParsedOvationGrid | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload as Record<string, unknown>;
  const coords = data.coordinates;
  if (!Array.isArray(coords) || coords.length === 0) return null;

  const rawGrid = new Uint8Array(OVATION_WIDTH * OVATION_HEIGHT);
  let maxProb = 0;
  let northPeak: AuroraHotspot = { lat: 68, lon: 0, prob: 0 };
  let southPeak: AuroraHotspot = { lat: -68, lon: 0, prob: 0 };

  for (let i = 0; i < coords.length; i++) {
    const pt = coords[i];
    if (!Array.isArray(pt) || pt.length < 3) continue;

    const lonRaw = Math.round(Number(pt[0]));
    const latRaw = Math.round(Number(pt[1]));
    const probRaw = Number(pt[2]);
    if (!Number.isFinite(lonRaw) || !Number.isFinite(latRaw) || !Number.isFinite(probRaw)) continue;
    if (latRaw < -90 || latRaw > 90) continue;

    const prob = Math.max(0, Math.min(100, Math.round(probRaw)));
    const x = (((lonRaw % OVATION_WIDTH) + OVATION_WIDTH) + 180) % OVATION_WIDTH;
    const y = latRaw + 90;
    const idx = y * OVATION_WIDTH + x;
    rawGrid[idx] = prob;

    if (prob > maxProb) maxProb = prob;
    const signedLon = normalizeLongitude(lonRaw > 180 ? lonRaw - 360 : lonRaw);
    if (latRaw >= 0 && prob > northPeak.prob) {
      northPeak = { lat: latRaw, lon: signedLon, prob };
    } else if (latRaw < 0 && prob > southPeak.prob) {
      southPeak = { lat: latRaw, lon: signedLon, prob };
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

  const obsTime =
    typeof data['Observation Time'] === 'string'
      ? data['Observation Time']
      : new Date().toISOString();
  const fcstTime =
    typeof data['Forecast Time'] === 'string' ? data['Forecast Time'] : obsTime;

  return {
    rgba,
    rawGrid,
    maxProb,
    northPeak,
    southPeak,
    observationTimeIso: obsTime,
    forecastTimeIso: fcstTime,
  };
}

/**
 * Finds the highest-probability northern auroral oval point on Earth's current night hemisphere.
 */
export function findNightsideNorthAuroraTarget(
  grid: ParsedOvationGrid,
  subsolarLonDeg: number,
): { lat: number; lon: number; prob: number } {
  const midnightLon = normalizeLongitude(subsolarLonDeg + 180);
  let bestScore = -1;
  let best = { lat: 66, lon: midnightLon, prob: 0 };

  // Search northern auroral zone (45°N to 84°N)
  for (let lat = 45; lat <= 84; lat++) {
    const y = lat + 90;
    const row = y * OVATION_WIDTH;
    for (let x = 0; x < OVATION_WIDTH; x++) {
      const prob = grid.rawGrid[row + x];
      if (prob <= 0) continue;
      const lon = x - 180;
      // Angular distance from local midnight meridian (0° = exact midnight, 180° = noon)
      const deltaLon = Math.abs(normalizeLongitude(lon - midnightLon));
      if (deltaLon > 105) continue; // Keep camera focused on nightside/twilight aurora
      const nightBias = 1.0 - (deltaLon / 120) * 0.35;
      const score = prob * nightBias;
      if (score > bestScore) {
        bestScore = score;
        best = { lat, lon, prob };
      }
    }
  }

  return best;
}

/**
 * Samples the live NOAA OVATION aurora probability (0..100%) at an arbitrary lat/lon.
 */
export function sampleOvationProbability(
  grid: ParsedOvationGrid | null,
  latDeg: number,
  lonDeg: number,
): number | null {
  if (!grid) return null;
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

async function fetchJsonWithTimeout(
  url: string,
): Promise<{ data: unknown | null; error?: string }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      mode: 'cors',
    });
    if (!res.ok) return { data: null, error: `HTTP ${res.status}` };
    return { data: await res.json() };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { data: null, error: msg };
  } finally {
    window.clearTimeout(timer);
  }
}

const SAME_ORIGIN_API_URL = '/api/space-weather';

/**
 * Fetches live NOAA SWPC OVATION aurora probability grid and Planetary Kp index.
 * Prefers the compact same-origin /api/space-weather endpoint (Vercel Function / Vite middleware)
 * for fast cached delivery, falling back automatically to direct NOAA SWPC CORS endpoints.
 */
export async function fetchLiveSpaceWeather(): Promise<LiveSpaceWeatherData | null> {
  const proxyRes = await fetchJsonWithTimeout(SAME_ORIGIN_API_URL);
  if (proxyRes.data && typeof proxyRes.data === 'object') {
    const bundle = proxyRes.data as Record<string, unknown>;
    const ovation = bundle.ovation ? parseOvationToGrid(bundle.ovation) : null;
    const kp = bundle.kp ? parseLatestKp(bundle.kp) : null;
    if (ovation || kp) {
      return {
        ovation,
        kp,
        fetchedAtIso:
          typeof bundle.fetchedAtIso === 'string'
            ? bundle.fetchedAtIso
            : new Date().toISOString(),
      };
    }
  }

  // Fallback to direct NOAA SWPC endpoints (pure static hosting without /api)
  const [ovationRes, kpRes] = await Promise.all([
    fetchJsonWithTimeout(NOAA_OVATION_URL),
    fetchJsonWithTimeout(NOAA_KP_URL),
  ]);

  const ovation = ovationRes.data ? parseOvationToGrid(ovationRes.data) : null;
  const kp = kpRes.data ? parseLatestKp(kpRes.data) : null;

  if (!ovation && !kp) return null;

  return {
    ovation,
    kp,
    fetchedAtIso: new Date().toISOString(),
  };
}
