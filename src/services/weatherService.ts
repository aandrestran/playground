import type { SurfaceWeather } from '@/types/terra';
import {
  CURRENT_FIELDS,
  DAILY_FIELDS,
  describeWmoWeatherCode,
  parseOpenMeteoForecast,
  readWeatherResponse,
} from '../../api/_lib/weatherCore.js';

export { describeWmoWeatherCode };

const SAME_ORIGIN_WEATHER_URL = '/api/weather';
const OPEN_METEO_DIRECT_URL = 'https://api.open-meteo.com/v1/forecast';
const PROXY_TIMEOUT_MS = 6500;
const DIRECT_TIMEOUT_MS = 8000;

async function fetchJsonWithAttemptTimeout(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Record<string, unknown> | null> {
  if (externalSignal?.aborted) return null;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const json = await res.json();
    return json && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/** Canonical `/api/weather` query (0.1° grid, no trailing `.0`, matching the route's 308 target exactly). */
export function canonicalWeatherQuery(latDeg: number, lonDeg: number): string {
  const lat = Math.round(latDeg * 10) / 10 || 0;
  const lon = Math.round(lonDeg * 10) / 10 || 0;
  return `?lat=${lat}&lon=${lon}`;
}

/**
 * Fetches live surface weather (+ timezone, day/night, today's high/low, sunrise/sunset and a 3-day outlook)
 * for a clicked Earth coordinate. Prefers /api/weather (0.1° edge-cached Vercel Function) with automatic
 * direct Open-Meteo fallback, using independent per-attempt timeouts so a stalled proxy still allows direct recovery.
 */
export async function fetchSurfaceWeather(
  latDeg: number,
  lonDeg: number,
  externalSignal?: AbortSignal,
): Promise<SurfaceWeather | null> {
  if (
    !Number.isFinite(latDeg) ||
    !Number.isFinite(lonDeg) ||
    latDeg < -90 ||
    latDeg > 90 ||
    lonDeg < -180 ||
    lonDeg > 180
  ) {
    return null;
  }
  if (externalSignal?.aborted) return null;

  const lat = Math.round(latDeg * 10) / 10 || 0;
  const lon = Math.round(lonDeg * 10) / 10 || 0;

  // Integer cells are sent as `lat=35` (not `35.0`) so the request is already canonical (no 308 hop).
  const proxyJson = await fetchJsonWithAttemptTimeout(
    `${SAME_ORIGIN_WEATHER_URL}${canonicalWeatherQuery(lat, lon)}`,
    PROXY_TIMEOUT_MS,
    externalSignal,
  );
  const viaProxy = readWeatherResponse(proxyJson, lat, lon);
  if (viaProxy) return viaProxy;

  if (externalSignal?.aborted) return null;

  // Fallback to direct Open-Meteo API if deployed without /api backend or proxy timed out
  const directUrl =
    `${OPEN_METEO_DIRECT_URL}?latitude=${lat}&longitude=${lon}` +
    `&current=${CURRENT_FIELDS}&daily=${DAILY_FIELDS}&forecast_days=3` +
    '&wind_speed_unit=kmh&timezone=auto';
  const directJson = await fetchJsonWithAttemptTimeout(directUrl, DIRECT_TIMEOUT_MS, externalSignal);
  return parseOpenMeteoForecast(directJson, lat, lon);
}
