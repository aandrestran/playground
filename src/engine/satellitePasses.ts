import * as THREE from 'three';
import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  jday,
  radiansToDegrees,
  type EciVec3,
} from 'satellite.js';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { computeGeometricSunAltitudeDeg, computeSunDirectionEq } from '@/engine/AstronomySystem';
import { EARTH_RADIUS_KM, eqjToThree, normalizeLongitude } from '@/engine/math/geo';
import { getDateTimeFormatter } from '@/engine/dateTimeFormatCache';
import { isBeyondOrbitReach, orbitFromRecord, propagateMinutes, type Orbit } from '@/engine/orbit';
import { PASS_VISIBILITY_ELEVATION_DEG } from '@/engine/satelliteFootprint';
import { isPointInEarthSunlight } from '@/engine/SatelliteSystem';
import type { SatellitePass } from '@/types/terra';

export interface SatellitePassSource {
  readonly noradId: number;
  readonly name: string;
  readonly shortName: string;
  readonly regime: 'LEO' | 'SSO' | 'GEO';
  readonly color: string;
  readonly orbit: Orbit;
  readonly tleEpochIso: string;
}

export interface PredictPassesOptions {
  /** Forecast horizon in hours from `fromDateMs` (default 24). */
  windowHours?: number;
  /** Minimum peak elevation above the horizon to include a pass (default 10°). */
  minPeakElevationDeg?: number;
  /** Rise/set elevation threshold used to bound each pass arc (default 5°). */
  horizonElevationDeg?: number;
  /** Maximum number of passes returned (default: every pass in the window). */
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
/** How far to scan past the window: longer than a pass that rises at its very end takes to reach its highest point. */
const SCAN_PAST_END_MIN = 15;
/** How often to check along a pass whether it can be seen. */
const SEEN_STEP_MIN = 1 / 6;
/** A glimpse of fewer checks than this does not count, unless the pass itself is that short. */
const MIN_SEEN_STEPS = 3;
/** Observer solar altitude below which twilight/night sky lets sunlit LEO spacecraft stand out. */
const VISIBLE_SUN_ALT_LIMIT_DEG = -6;
/** Crewed stations and Hubble are prioritized when surfacing top passes in a mixed list. */
const FEATURED_NORAD_IDS = new Set([25544, 48274, 20580]);
/** NOAA-20 and Sentinel-2A: the two that CelesTrak's list of the brightest satellites leaves out. */
const TOO_FAINT_NORAD_IDS = new Set([43013, 40697]);

const MIN_ORBIT_RADIUS_KM = EARTH_RADIUS_KM * 0.9;
const MAX_ORBIT_RADIUS_KM = EARTH_RADIUS_KM * 100;

let cachedFallbackSources: SatellitePassSource[] | null = null;

/** The satellites on their saved orbits, for when the live ones have not arrived. */
export function buildFallbackPassSources(): SatellitePassSource[] {
  if (cachedFallbackSources) return cachedFallbackSources;
  cachedFallbackSources = TRACKED_SATELLITES.map((def) => ({
    noradId: def.noradId,
    name: def.name,
    shortName: def.shortName,
    regime: def.regime,
    color: def.color,
    orbit: orbitFromRecord(def.savedOrbit),
    tleEpochIso: def.savedOrbit.EPOCH,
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
  orbit: Orbit,
  obs: ObserverGeodeticRad,
  startJd: number,
  baseMin: number,
  offsetMin: number,
): LookSample | null {
  const pv = propagateMinutes(orbit, baseMin + offsetMin);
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
  orbit: Orbit,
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
  let fc = sampleSatelliteLook(orbit, obs, startJd, baseMin, c);
  let fd = sampleSatelliteLook(orbit, obs, startJd, baseMin, d);

  for (let i = 0; i < 16 && b - a > 1 / 60; i++) {
    if (!fc || !fd) break;
    if (fc.elRad < fd.elRad) {
      a = c;
      c = d;
      fc = fd;
      d = a + invPhi * (b - a);
      fd = sampleSatelliteLook(orbit, obs, startJd, baseMin, d);
    } else {
      b = d;
      d = c;
      fd = fc;
      c = b - invPhi * (b - a);
      fc = sampleSatelliteLook(orbit, obs, startJd, baseMin, c);
    }
  }
  const mid = (a + b) / 2;
  const sample = sampleSatelliteLook(orbit, obs, startJd, baseMin, mid) ?? fc ?? fd;
  return sample ? { offsetMin: mid, sample } : null;
}

/** Bisects `[loMin, hiMin]` where elevation crosses `thresholdRad` (`rising` = low→high). */
function refineHorizonCrossing(
  orbit: Orbit,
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
    const sample = sampleSatelliteLook(orbit, obs, startJd, baseMin, mid);
    if (!sample) break;
    best = { offsetMin: mid, sample };
    const above = sample.elRad >= thresholdRad;
    if (rising ? above : !above) b = mid;
    else a = mid;
  }
  if (best) return best;
  const fallback = sampleSatelliteLook(orbit, obs, startJd, baseMin, rising ? a : b);
  return fallback ? { offsetMin: rising ? a : b, sample: fallback } : null;
}

/**
 * Whether a pass can be seen, and which part of it, judged every ten seconds that it is 10° up. Its highest point
 * alone does not tell: many a pass enters or leaves Earth's shadow on the way. Times are minutes into the scan.
 */
function classifyPassVisibility(
  pass: { noradId: number; riseMin: number; peakMin: number; setMin: number },
  lookAt: (offsetMin: number) => LookSample | null,
  toMs: (offsetMin: number) => number,
  latDeg: number,
  lonDeg: number,
): Pick<SatellitePass, 'visibility' | 'seenSpan' | 'satelliteSunlit' | 'observerSunAltDeg'> {
  const { noradId, riseMin, peakMin, setMin } = pass;
  // Over the minutes of a pass the Sun hardly moves against the stars, and its height in the sky changes evenly.
  const sunDirEq = computeSunDirectionEq(new Date(toMs(peakMin)));
  const [sunAltAtRiseDeg, sunAltAtSetDeg] = [riseMin, setMin].map((offsetMin) =>
    computeGeometricSunAltitudeDeg(new Date(toMs(offsetMin)), latDeg, lonDeg),
  );
  const sunAltDegAt = (offsetMin: number) =>
    sunAltAtRiseDeg + ((sunAltAtSetDeg - sunAltAtRiseDeg) * (offsetMin - riseMin)) / (setMin - riseMin);
  const isDarkAt = (offsetMin: number) => sunAltDegAt(offsetMin) < VISIBLE_SUN_ALT_LIMIT_DEG;
  const isSunlit = ({ posEci }: LookSample) =>
    isPointInEarthSunlight(
      eqjToThree(posEci.x / EARTH_RADIUS_KM, posEci.y / EARTH_RADIUS_KM, posEci.z / EARTH_RADIUS_KM, new THREE.Vector3()),
      sunDirEq,
    );

  // Steps are counted from the peak, so that a pass which only just gets 10° up is judged there.
  const stepsToPeak = Math.floor((peakMin - riseMin) / SEEN_STEP_MIN);
  const highUp: { atMin: number; elevationDeg: number; isSeen: boolean }[] = [];
  for (let atMin = peakMin - stepsToPeak * SEEN_STEP_MIN; atMin <= setMin; atMin += SEEN_STEP_MIN) {
    const look = lookAt(atMin);
    const elevationDeg = look ? radiansToDegrees(look.elRad) : 0;
    if (!look || elevationDeg < PASS_VISIBILITY_ELEVATION_DEG) continue;
    highUp.push({ atMin, elevationDeg, isSeen: isDarkAt(atMin) && isSunlit(look) });
  }
  const seen = highUp.filter((moment) => moment.isSeen);

  const peakLook = lookAt(peakMin);
  const atPeak = { satelliteSunlit: peakLook !== null && isSunlit(peakLook), observerSunAltDeg: sunAltDegAt(peakMin) };
  if (seen.length === 0 || seen.length < Math.min(highUp.length, MIN_SEEN_STEPS)) {
    return { visibility: isDarkAt(peakMin) ? 'eclipsed' : 'daylight', seenSpan: null, ...atPeak };
  }
  return {
    visibility: TOO_FAINT_NORAD_IDS.has(noradId) ? 'faint' : 'visible',
    seenSpan:
      seen.length === highUp.length
        ? null
        : {
            startMs: toMs(seen[0].atMin),
            endMs: toMs(seen[seen.length - 1].atMin),
            maxElevationDeg: Math.max(...seen.map((moment) => moment.elevationDeg)),
          },
    ...atPeak,
  };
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
  const maxPasses = Math.max(1, options.maxPasses ?? Infinity);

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
  const totalScanMin = IN_PROGRESS_LOOKBACK_MIN + windowHours * 60 + SCAN_PAST_END_MIN;
  const startJd = jday(new Date(scanStartMs));
  const toMs = (offsetMin: number): number => Math.round(scanStartMs + offsetMin * MS_PER_MIN);

  const passes: SatellitePass[] = [];

  for (const src of sources) {
    if (src.regime === 'GEO') continue;
    const baseMin = (startJd - src.orbit.near.jdsatepoch) * 1440;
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
      const peak = refinePeakMinute(src.orbit, obs, startJd, baseMin, peakLo, peakHi);
      if (!peak || peak.sample.elRad < minPeakRad) return;

      const rise = refineHorizonCrossing(
        src.orbit,
        obs,
        startJd,
        baseMin,
        passEnterMin,
        peak.offsetMin,
        horizonRad,
        true,
      );
      const set = refineHorizonCrossing(
        src.orbit,
        obs,
        startJd,
        baseMin,
        peak.offsetMin,
        exitMin,
        horizonRad,
        false,
      );
      if (!rise || !set) return;

      const riseMs = toMs(rise.offsetMin);
      const peakMs = toMs(peak.offsetMin);
      const setMs = toMs(set.offsetMin);

      // Ignore passes that already ended before `fromDateMs` or start beyond the requested window.
      if (setMs <= fromDateMs || riseMs > fromDateMs + windowHours * 3_600_000) return;
      if (setMs <= riseMs) return;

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
        isRough: isBeyondOrbitReach(peakMs, src.tleEpochIso),
        ...classifyPassVisibility(
          { noradId: src.noradId, riseMin: rise.offsetMin, peakMin: peak.offsetMin, setMin: set.offsetMin },
          (offsetMin) => sampleSatelliteLook(src.orbit, obs, startJd, baseMin, offsetMin),
          toMs,
          latDeg,
          normLon,
        ),
      });
    };

    while (t <= totalScanMin) {
      const sample = sampleSatelliteLook(src.orbit, obs, startJd, baseMin, t);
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
    // The stations and Hubble outshine the rest, so they get the rows first.
    const visible = upcoming.filter((p) => p.visibility === 'visible');
    const isFeatured = (p: SatellitePass) => FEATURED_NORAD_IDS.has(p.noradId);
    return [...visible.filter(isFeatured), ...visible.filter((p) => !isFeatured(p))]
      .slice(0, limit)
      .sort((a, b) => a.riseMs - b.riseMs);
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

  const formatWithZone = (zone: string, suffix: string): string | null => {
    const timeFmt = getDateTimeFormatter('timeH23', zone);
    if (!timeFmt) return null;
    const dayFmt = getDateTimeFormatter('isoDate', zone);
    if (!dayFmt) return null;
    const timeStr = timeFmt.format(target);
    const targetDay = dayFmt.format(target);
    const refDay = dayFmt.format(ref);
    if (targetDay === refDay) return `${timeStr}${suffix}`;
    const tomorrowDay = dayFmt.format(new Date(ref.getTime() + MS_PER_DAY));
    if (targetDay === tomorrowDay) return `Tmrw ${timeStr}${suffix}`;
    const weekdayFmt = getDateTimeFormatter('weekdayShort', zone);
    if (!weekdayFmt) return null;
    return `${weekdayFmt.format(target)} ${timeStr}${suffix}`;
  };

  if (tz) {
    const formatted = formatWithZone(tz, '');
    if (formatted !== null) return formatted;
  }
  return formatWithZone('UTC', ' UTC') ?? '—';
}

/** When to look for a pass that can only partly be seen, and how high it gets then ("05:54–05:57, up to 62°"). */
export function formatSeenSpan(
  span: NonNullable<SatellitePass['seenSpan']>,
  timeZone: string | null | undefined,
): string {
  const zone = timeZone?.trim();
  const local = zone ? getDateTimeFormatter('timeH23', zone) : null;
  const timeFmt = local ?? getDateTimeFormatter('timeH23', 'UTC');
  if (!timeFmt) return '—';
  const [from, until] = [timeFmt.format(span.startMs), timeFmt.format(span.endMs)];
  const times = from === until ? from : `${from}–${until}`;
  return `${times}${local ? '' : ' UTC'}, up to ${Math.round(span.maxElevationDeg)}°`;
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
