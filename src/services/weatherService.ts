import { degreesToCompass } from '@/engine/math/geo';
import type { SurfaceWeather } from '@/types/terra';

const SAME_ORIGIN_WEATHER_URL = '/api/weather';
const OPEN_METEO_DIRECT_URL = 'https://api.open-meteo.com/v1/forecast';
const PROXY_TIMEOUT_MS = 6500;
const DIRECT_TIMEOUT_MS = 8000;

/**
 * Decodes WMO standard weather interpretation codes (Open-Meteo) into concise human-readable conditions.
 */
export function describeWmoWeatherCode(code: number): string {
  switch (code) {
    case 0:
      return 'Clear Sky';
    case 1:
      return 'Mainly Clear';
    case 2:
      return 'Partly Cloudy';
    case 3:
      return 'Overcast';
    case 45:
    case 48:
      return 'Fog';
    case 51:
      return 'Light Drizzle';
    case 53:
      return 'Moderate Drizzle';
    case 55:
      return 'Dense Drizzle';
    case 56:
    case 57:
      return 'Freezing Drizzle';
    case 61:
      return 'Light Rain';
    case 63:
      return 'Moderate Rain';
    case 65:
      return 'Heavy Rain';
    case 66:
    case 67:
      return 'Freezing Rain';
    case 71:
      return 'Light Snow';
    case 73:
      return 'Moderate Snow';
    case 75:
      return 'Heavy Snow';
    case 77:
      return 'Snow Grains';
    case 80:
      return 'Light Showers';
    case 81:
      return 'Rain Showers';
    case 82:
      return 'Heavy Showers';
    case 85:
    case 86:
      return 'Snow Showers';
    case 95:
      return 'Thunderstorm';
    case 96:
    case 99:
      return 'Severe Thunderstorm';
    default:
      return 'Fair Conditions';
  }
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeUtcIso(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim().replace(' ', 'T');
    const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed);
    const parsed = Date.parse(hasZone ? trimmed : `${trimmed}Z`);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

function hydrateWeather(raw: Record<string, unknown>, lat: number, lon: number): SurfaceWeather | null {
  const temperatureC = toFiniteNumber(raw.temperatureC);
  const windSpeedKmh = toFiniteNumber(raw.windSpeedKmh);
  if (temperatureC === null || windSpeedKmh === null) return null;

  const apparentTempC = toFiniteNumber(raw.apparentTempC) ?? temperatureC;
  const humidityPct = toFiniteNumber(raw.humidityPct) ?? 0;
  const weatherCode = toFiniteNumber(raw.weatherCode) ?? 0;
  const cloudCoverPct = toFiniteNumber(raw.cloudCoverPct) ?? 0;
  const pressureHpa = toFiniteNumber(raw.pressureHpa) ?? 1013;
  const windDirectionDeg = toFiniteNumber(raw.windDirectionDeg) ?? 0;

  return {
    lat,
    lon,
    temperatureC,
    apparentTempC,
    humidityPct,
    weatherCode,
    conditionLabel: describeWmoWeatherCode(weatherCode),
    cloudCoverPct,
    pressureHpa,
    windSpeedKmh,
    windDirectionDeg,
    windCompass: degreesToCompass(windDirectionDeg),
    observedTimeUtc: normalizeUtcIso(raw.observedTimeUtc),
  };
}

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

/**
 * Fetches live surface weather for a clicked Earth coordinate.
 * Prefers /api/weather (0.1° edge-cached Vercel Function) with automatic direct Open-Meteo fallback,
 * using independent per-attempt timeouts so a stalled proxy still allows direct recovery.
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
  const canonicalLat = lat.toFixed(1);
  const canonicalLon = lon.toFixed(1);

  const proxyJson = await fetchJsonWithAttemptTimeout(
    `${SAME_ORIGIN_WEATHER_URL}?lat=${encodeURIComponent(canonicalLat)}&lon=${encodeURIComponent(canonicalLon)}`,
    PROXY_TIMEOUT_MS,
    externalSignal,
  );
  if (proxyJson) {
    const parsed = hydrateWeather(proxyJson, lat, lon);
    if (parsed) return parsed;
  }

  if (externalSignal?.aborted) return null;

  // Fallback to direct Open-Meteo API if deployed without /api backend or proxy timed out
  const directUrl =
    `${OPEN_METEO_DIRECT_URL}?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m' +
    '&wind_speed_unit=kmh&timezone=GMT';
  const directJson = await fetchJsonWithAttemptTimeout(directUrl, DIRECT_TIMEOUT_MS, externalSignal);
  const current = directJson?.current as Record<string, unknown> | undefined;
  if (!current || typeof current !== 'object') return null;

  return hydrateWeather(
    {
      temperatureC: current.temperature_2m,
      apparentTempC: current.apparent_temperature,
      humidityPct: current.relative_humidity_2m,
      weatherCode: current.weather_code,
      cloudCoverPct: current.cloud_cover,
      pressureHpa: current.surface_pressure,
      windSpeedKmh: current.wind_speed_10m,
      windDirectionDeg: current.wind_direction_10m,
      observedTimeUtc: current.time,
    },
    lat,
    lon,
  );
}
