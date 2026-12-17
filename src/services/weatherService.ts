import type { SurfaceWeather } from '@/types/terra';
import { fetchJson } from '../../api/_lib/http.js';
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
  const proxyJson = await fetchJson(`${SAME_ORIGIN_WEATHER_URL}${canonicalWeatherQuery(lat, lon)}`, {
    timeoutMs: PROXY_TIMEOUT_MS,
    signal: externalSignal,
  });
  const viaProxy = readWeatherResponse(proxyJson, lat, lon);
  if (viaProxy) return viaProxy;

  if (externalSignal?.aborted) return null;

  // Fallback to direct Open-Meteo API if deployed without /api backend or proxy timed out
  const directUrl =
    `${OPEN_METEO_DIRECT_URL}?latitude=${lat}&longitude=${lon}` +
    `&current=${CURRENT_FIELDS}&daily=${DAILY_FIELDS}&forecast_days=3` +
    '&wind_speed_unit=kmh&timezone=auto';
  const directJson = await fetchJson(directUrl, { timeoutMs: DIRECT_TIMEOUT_MS, signal: externalSignal });
  return parseOpenMeteoForecast(directJson, lat, lon);
}
