import * as THREE from 'three';
import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  jday,
  radiansToDegrees,
  sgp4,
  twoline2satrec,
  type EciVec3,
  type SatRec,
} from 'satellite.js';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { computeGeometricSunAltitudeDeg, computeSunDirectionEq } from '@/engine/AstronomySystem';
import { EARTH_RADIUS_KM, eqjToThree, normalizeLongitude } from '@/engine/math/geo';
import { isPointInEarthSunlight } from '@/engine/SatelliteSystem';
import type { SatellitePass, SatellitePassVisibility } from '@/types/terra';

export interface SatellitePassSource {
  readonly noradId: number;
  readonly name: string;
  readonly shortName: string;
  readonly regime: 'LEO' | 'SSO' | 'GEO';
  readonly color: string;
  readonly satrec: SatRec;
  readonly tleEpochIso: string;
}

export interface PredictPassesOptions {
  /** Forecast horizon in hours from `fromDateMs` (default 24). */
  windowHours?: number;
  /** Minimum peak elevation above the horizon to include a pass (default 10°). */
  minPeakElevationDeg?: number;
  /** Rise/set elevation threshold used to bound each pass arc (default 5°). */
  horizonElevationDeg?: number;
  /** Maximum number of passes returned (default 24). */
  maxPasses?: number;
}

export interface SelectDisplayPassesOptions {
  visibleOnly?: boolean;
  limit?: number;
  nowMs: number;
}

const MS_PER_MIN = 60_000;
const MS_PER_DAY = 86_400_000;
const IN_PROGRESS_LOOKBACK_MIN = 15;
/** Observer solar altitude below which twilight/night sky lets sunlit LEO spacecraft stand out. */
const VISIBLE_SUN_ALT_LIMIT_DEG = -6;
/** Crewed stations and Hubble are prioritized when surfacing top passes in a mixed list. */
const FEATURED_NORAD_IDS = new Set([25544, 48274, 20580]);

const MIN_ORBIT_RADIUS_KM = EARTH_RADIUS_KM * 0.9;
const MAX_ORBIT_RADIUS_KM = EARTH_RADIUS_KM * 100;

let cachedFallbackSources: SatellitePassSource[] | null = null;

/** Cached SatRec sources derived from the bundled verified fallback TLEs. */
export function buildFallbackPassSources(): SatellitePassSource[] {
  if (cachedFallbackSources) return cachedFallbackSources;
  cachedFallbackSources = TRACKED_SATELLITES.map((def) => ({
    noradId: def.noradId,
    name: def.name,
    shortName: def.shortName,
    regime: def.regime,
    color: def.color,
    satrec: twoline2satrec(def.fallbackTle.line1, def.fallbackTle.line2),
    tleEpochIso: def.fallbackTle.epochIso,
  }));
  return cachedFallbackSources;
}

interface LookSample {
  elRad: number;
  azDeg: number;
  rangeKm: number;
  posEci: EciVec3<number>;
}

interface ObserverGeodeticRad {
  latitude: number;
  longitude: number;
  height: number;
}

function normalizeAzimuthDeg(rad: number): number {
  const deg = radiansToDegrees(rad);
  return ((deg % 360) + 360) % 360;
}

function sampleSatelliteLook(
  satrec: SatRec,
  obs: ObserverGeodeticRad,
  startJd: number,
  baseMin: number,
  offsetMin: number,
): LookSample | null {
  const pv = sgp4(satrec, baseMin + offsetMin);
  if (!pv || !pv.position) return null;
  const { x, y, z } = pv.position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const radiusKm = Math.hypot(x, y, z);
  if (radiusKm < MIN_ORBIT_RADIUS_KM || radiusKm > MAX_ORBIT_RADIUS_KM) return null;

  const gmst = gstime(startJd + offsetMin / 1440);
  const ecf = eciToEcf(pv.position, gmst);
  const look = ecfToLookAngles(obs, ecf);
  if (!Number.isFinite(look.elevation) || !Number.isFinite(look.azimuth) || !Number.isFinite(look.rangeSat)) {
    return null;
  }
  return {
    elRad: look.elevation,
    azDeg: normalizeAzimuthDeg(look.azimuth),
    rangeKm: look.rangeSat,
    posEci: pv.position,
  };
}

/** Golden-section maximization of elevation on `[loMin, hiMin]` to ~1 s accuracy. */
function refinePeakMinute(
  satrec: SatRec,
  obs: ObserverGeodeticRad,
  startJd: number,
  baseMin: number,
  loMin: number,
  hiMin: number,
): { offsetMin: number; sample: LookSample } | null {
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let a = loMin;
  let b = hiMin;
  let c = b - invPhi * (b - a);
  let d = a + invPhi * (b - a);
  let fc = sampleSatelliteLook(satrec, obs, startJd, baseMin, c);
  let fd = sampleSatelliteLook(satrec, obs, startJd, baseMin, d);

  for (let i = 0; i < 16 && b - a > 1 / 60; i++) {
    if (!fc || !fd) break;
    if (fc.elRad < fd.elRad) {
      a = c;
      c = d;
      fc = fd;
      d = a + invPhi * (b - a);
      fd = sampleSatelliteLook(satrec, obs, startJd, baseMin, d);
    } else {
      b = d;
      d = c;
      fd = fc;
      c = b - invPhi * (b - a);
      fc = sampleSatelliteLook(satrec, obs, startJd, baseMin, c);
    }
  }
  const mid = (a + b) / 2;
  const sample = sampleSatelliteLook(satrec, obs, startJd, baseMin, mid) ?? fc ?? fd;
  return sample ? { offsetMin: mid, sample } : null;
}

/** Bisects `[loMin, hiMin]` where elevation crosses `thresholdRad` (`rising` = low→high). */
function refineHorizonCrossing(
  satrec: SatRec,
  obs: ObserverGeodeticRad,
  startJd: number,
  baseMin: number,
  loMin: number,
  hiMin: number,
  thresholdRad: number,
  rising: boolean,
): { offsetMin: number; sample: LookSample } | null {
  let a = loMin;
  let b = hiMin;
  let best: { offsetMin: number; sample: LookSample } | null = null;
  for (let i = 0; i < 14 && b - a > 1 / 60; i++) {
    const mid = (a + b) / 2;
    const sample = sampleSatelliteLook(satrec, obs, startJd, baseMin, mid);
    if (!sample) break;
    best = { offsetMin: mid, sample };
    const above = sample.elRad >= thresholdRad;
    if (rising ? above : !above) b = mid;
    else a = mid;
  }
  if (best) return best;
  const fallback = sampleSatelliteLook(satrec, obs, startJd, baseMin, rising ? a : b);
  return fallback ? { offsetMin: rising ? a : b, sample: fallback } : null;
}

function classifyPassVisibility(
  peakDate: Date,
  peakPosEci: EciVec3<number>,
  latDeg: number,
  lonDeg: number,
): { visibility: SatellitePassVisibility; satelliteSunlit: boolean; observerSunAltDeg: number } {
  const sunDirEq = computeSunDirectionEq(peakDate);
  const physicalEq = eqjToThree(
    peakPosEci.x / EARTH_RADIUS_KM,
    peakPosEci.y / EARTH_RADIUS_KM,
    peakPosEci.z / EARTH_RADIUS_KM,
    new THREE.Vector3(),
  );
  const satelliteSunlit = isPointInEarthSunlight(physicalEq, sunDirEq);
  const observerSunAltDeg = computeGeometricSunAltitudeDeg(peakDate, latDeg, lonDeg);

  let visibility: SatellitePassVisibility;
  if (observerSunAltDeg < VISIBLE_SUN_ALT_LIMIT_DEG) {
    visibility = satelliteSunlit ? 'visible' : 'eclipsed';
  } else {
    visibility = 'daylight';
  }
  return { visibility, satelliteSunlit, observerSunAltDeg };
}

/**
 * Predicts upcoming (and currently in-progress) overhead satellite passes for any Earth coordinate.
 * Excludes GEO satellites (which remain stationary relative to an observer) and uses adaptive SGP4
 * scanning with ~1-second peak and horizon refinement.
 */
export function predictSatellitePasses(
  latDeg: number,
  lonDeg: number,
  fromDateMs: number,
  sources: readonly SatellitePassSource[] = buildFallbackPassSources(),
  options: PredictPassesOptions = {},
): SatellitePass[] {
  if (
    !Number.isFinite(latDeg) ||
    !Number.isFinite(lonDeg) ||
    !Number.isFinite(fromDateMs) ||
    latDeg < -90 ||
    latDeg > 90
  ) {
    return [];
  }

  const windowHours = Math.max(1, Math.min(72, options.windowHours ?? 24));
  const minPeakElevationDeg = Math.max(1, Math.min(85, options.minPeakElevationDeg ?? 10));
  const horizonElevationDeg = Math.max(0, Math.min(minPeakElevationDeg, options.horizonElevationDeg ?? 5));
  const maxPasses = Math.max(1, options.maxPasses ?? 24);

  const minPeakRad = degreesToRadians(minPeakElevationDeg);
  const horizonRad = degreesToRadians(horizonElevationDeg);
  const normLon = normalizeLongitude(lonDeg);
  const obs: ObserverGeodeticRad = {
    latitude: degreesToRadians(latDeg),
    longitude: degreesToRadians(normLon),
    height: 0,
  };

  // Start slightly before `fromDateMs` so an overhead pass already in progress keeps its true rise time.
  const scanStartMs = fromDateMs - IN_PROGRESS_LOOKBACK_MIN * MS_PER_MIN;
  const totalScanMin = IN_PROGRESS_LOOKBACK_MIN + windowHours * 60;
  const startJd = jday(new Date(scanStartMs));

  const passes: SatellitePass[] = [];

  for (const src of sources) {
    if (src.regime === 'GEO') continue;
    const baseMin = (startJd - src.satrec.jdsatepoch) * 1440;
    if (!Number.isFinite(baseMin)) continue;

    let t = 0;
    let prevT = 0;
    let inPass = false;
    let passEnterMin = 0;
    let coarsePeakMin = 0;
    let coarsePeakEl = -Infinity;

    const finalizeInterval = (exitMin: number) => {
      // Expand search bracket around coarse peak by ±1.5 min clamped to interval
      const peakLo = Math.max(passEnterMin, coarsePeakMin - 1.5);
      const peakHi = Math.min(exitMin, coarsePeakMin + 1.5);
      const peak = refinePeakMinute(src.satrec, obs, startJd, baseMin, peakLo, peakHi);
      if (!peak || peak.sample.elRad < minPeakRad) return;

      const rise = refineHorizonCrossing(
        src.satrec,
        obs,
        startJd,
        baseMin,
        passEnterMin,
        peak.offsetMin,
        horizonRad,
        true,
      );
      const set = refineHorizonCrossing(
        src.satrec,
        obs,
        startJd,
        baseMin,
        peak.offsetMin,
        exitMin,
        horizonRad,
        false,
      );
      if (!rise || !set) return;

      const riseMs = Math.round(scanStartMs + rise.offsetMin * MS_PER_MIN);
      const peakMs = Math.round(scanStartMs + peak.offsetMin * MS_PER_MIN);
      const setMs = Math.round(scanStartMs + set.offsetMin * MS_PER_MIN);

      // Ignore passes that already ended before `fromDateMs` or start beyond the requested window.
      if (setMs <= fromDateMs || riseMs > fromDateMs + windowHours * 3_600_000) return;
      if (setMs <= riseMs) return;

      const vis = classifyPassVisibility(new Date(peakMs), peak.sample.posEci, latDeg, normLon);

      passes.push({
        noradId: src.noradId,
        name: src.name,
        shortName: src.shortName,
        regime: src.regime,
        color: src.color,
        riseMs,
        peakMs,
        setMs,
        maxElevationDeg: radiansToDegrees(peak.sample.elRad),
        riseAzimuthDeg: rise.sample.azDeg,
        peakAzimuthDeg: peak.sample.azDeg,
        setAzimuthDeg: set.sample.azDeg,
        peakRangeKm: peak.sample.rangeKm,
        durationSec: Math.max(1, Math.round((setMs - riseMs) / 1000)),
        ...vis,
      });
    };

    while (t <= totalScanMin) {
      const sample = sampleSatelliteLook(src.satrec, obs, startJd, baseMin, t);
      if (!sample) {
        if (inPass) {
          finalizeInterval(t);
          inPass = false;
        }
        prevT = t;
        t += 2;
        continue;
      }

      if (sample.elRad > 0) {
        if (!inPass) {
          inPass = true;
          passEnterMin = prevT;
          coarsePeakMin = t;
          coarsePeakEl = sample.elRad;
        } else if (sample.elRad > coarsePeakEl) {
          coarsePeakMin = t;
          coarsePeakEl = sample.elRad;
        }
        prevT = t;
        t += 1;
      } else {
        if (inPass) {
          finalizeInterval(t);
          inPass = false;
        }
        prevT = t;
        // Conservative adaptive stepping: LEO elevation changes ≤ ~1°/s, so 4m at < -30° never skips a pass.
        t += sample.elRad < -0.52 ? 4 : sample.elRad < -0.25 ? 2 : 1;
      }
    }

    if (inPass) {
      finalizeInterval(Math.min(totalScanMin + 15, t + 12));
    }
  }

  passes.sort((a, b) => a.riseMs - b.riseMs || b.maxElevationDeg - a.maxElevationDeg || a.noradId - b.noradId);
  return passes.slice(0, maxPasses);
}

/**
 * Picks up to `limit` passes for the place inspector card.
 * In `All` mode, keeps active and soonest passes while ensuring the soonest visible pass and soonest
 * crewed-station/Hubble pass aren't buried behind lower-priority daylight observatory passes.
 */
export function selectDisplayPasses(
  passes: readonly SatellitePass[],
  options: SelectDisplayPassesOptions,
): SatellitePass[] {
  const limit = Math.max(1, options.limit ?? 4);
  const upcoming = passes.filter((p) => p.setMs > options.nowMs);
  if (options.visibleOnly) {
    return upcoming.filter((p) => p.visibility === 'visible').slice(0, limit);
  }
  if (upcoming.length <= limit) return [...upcoming];

  const isInProgress = (p: SatellitePass) => p.riseMs <= options.nowMs && options.nowMs < p.setMs;
  const chosen: SatellitePass[] = [];
  const add = (p: SatellitePass | undefined) => {
    if (!p || chosen.includes(p) || chosen.length >= limit) return;
    chosen.push(p);
  };

  // 1. Any pass currently overhead right now
  for (const p of upcoming) {
    if (isInProgress(p)) add(p);
  }
  // 2. Soonest naked-eye visible pass (preferring crewed stations / Hubble if one is visible)
  add(upcoming.find((p) => p.visibility === 'visible' && FEATURED_NORAD_IDS.has(p.noradId)));
  add(upcoming.find((p) => p.visibility === 'visible'));
  // 3. Soonest crewed-station / Hubble pass (e.g. ISS) if not already picked
  add(upcoming.find((p) => FEATURED_NORAD_IDS.has(p.noradId)));
  // 4. Fill remaining slots with soonest overall passes
  for (const p of upcoming) {
    add(p);
  }

  return chosen.sort((a, b) => a.riseMs - b.riseMs || b.maxElevationDeg - a.maxElevationDeg || a.noradId - b.noradId);
}

/** Bucket key (~10 min) so React doesn't re-run pass prediction at 4 Hz while simulation time ticks. */
export function passPredictionBucket(dateMs: number): number {
  const bucketMs = 10 * MS_PER_MIN;
  return Number.isFinite(dateMs) ? Math.floor(dateMs / bucketMs) * bucketMs : 0;
}

/** Formats a pass's start time in the place's timezone, noting "Tomorrow" when on a later local day. */
export function formatPassStartTime(
  utcMs: number,
  referenceMs: number,
  timeZone: string | null | undefined,
): string {
  if (!Number.isFinite(utcMs)) return '—';
  const target = new Date(utcMs);
  const ref = new Date(Number.isFinite(referenceMs) ? referenceMs : utcMs);
  const tz = timeZone && timeZone.trim() ? timeZone.trim() : null;

  const formatWithZone = (zone: string, suffix: string): string => {
    const timeStr = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(target);
    const dayFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const targetDay = dayFmt.format(target);
    const refDay = dayFmt.format(ref);
    if (targetDay === refDay) return `${timeStr}${suffix}`;
    const tomorrowDay = dayFmt.format(new Date(ref.getTime() + MS_PER_DAY));
    if (targetDay === tomorrowDay) return `Tmrw ${timeStr}${suffix}`;
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(target);
    return `${weekday} ${timeStr}${suffix}`;
  };

  if (tz) {
    try {
      return formatWithZone(tz, '');
    } catch {
      // Invalid IANA timezone string: fall back to UTC
    }
  }
  return formatWithZone('UTC', ' UTC');
}

/** Compact relative status for a pass ("Overhead now", "in 14m", "in 3h 20m"). */
export function formatPassCountdown(riseMs: number, setMs: number, nowMs: number): string {
  if (!Number.isFinite(riseMs) || !Number.isFinite(setMs) || !Number.isFinite(nowMs)) return '';
  if (riseMs <= nowMs && nowMs < setMs) return 'Overhead now';
  if (nowMs >= setMs) return 'Passed';
  const diffMin = Math.max(1, Math.round((riseMs - nowMs) / MS_PER_MIN));
  if (diffMin < 60) return `in ${diffMin}m`;
  const hrs = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  return mins > 0 ? `in ${hrs}h ${mins}m` : `in ${hrs}h`;
}

/** Compact pass duration ("6m", "<1m"). */
export function formatPassDuration(durationSec: number): string {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return '—';
  if (durationSec < 45) return '<1m';
  return `${Math.round(durationSec / 60)}m`;
}
