import { degreesToCompass } from '@/engine/math/geo';
import type { SurfaceWeather } from '@/types/terra';
import {
  CURRENT_FIELDS,
  DAILY_FIELDS,
  describeWmoWeatherCode,
  firstOf,
  localWallClock,
  normalizeUtcIso,
  parseDailyForecast,
  toFiniteNumber,
} from '../../api/_lib/weatherCore.js';

export { describeWmoWeatherCode };

const SAME_ORIGIN_WEATHER_URL = '/api/weather';
const OPEN_METEO_DIRECT_URL = 'https://api.open-meteo.com/v1/forecast';
const PROXY_TIMEOUT_MS = 6500;
const DIRECT_TIMEOUT_MS = 8000;

function optionalString(val: unknown): string | null {
  return typeof val === 'string' && val.trim() ? val.trim() : null;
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
  const utcOffsetSeconds = toFiniteNumber(raw.utcOffsetSeconds);

  const weather: SurfaceWeather = {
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
    timezone: optionalString(raw.timezone),
    timezoneAbbreviation: optionalString(raw.timezoneAbbreviation),
    utcOffsetSeconds,
    isDay: typeof raw.isDay === 'boolean' ? raw.isDay : null,
    dailyHighC: toFiniteNumber(raw.dailyHighC),
    dailyLowC: toFiniteNumber(raw.dailyLowC),
    sunriseLocal: localWallClock(raw.sunriseLocal),
    sunsetLocal: localWallClock(raw.sunsetLocal),
  };
  if (Array.isArray(raw.dailyForecast)) {
    // Re-validate through the shared parser shape to drop malformed days from any source.
    weather.dailyForecast = raw.dailyForecast
      .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object')
      .map((d) => ({
        date: typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : '',
        weatherCode: toFiniteNumber(d.weatherCode) ?? NaN,
        tempMaxC: toFiniteNumber(d.tempMaxC) ?? NaN,
        tempMinC: toFiniteNumber(d.tempMinC) ?? NaN,
        uvIndexMax: toFiniteNumber(d.uvIndexMax),
        precipProbMax: toFiniteNumber(d.precipProbMax),
      }))
      .filter((d) => d.date && Number.isFinite(d.weatherCode) && Number.isFinite(d.tempMaxC) && Number.isFinite(d.tempMinC))
      .slice(0, 3)
      .map((d) => ({ ...d, condition: describeWmoWeatherCode(d.weatherCode) }));
  }
  return weather;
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
  if (proxyJson) {
    const parsed = hydrateWeather(proxyJson, lat, lon);
    if (parsed) return parsed;
  }

  if (externalSignal?.aborted) return null;

  // Fallback to direct Open-Meteo API if deployed without /api backend or proxy timed out
  const directUrl =
    `${OPEN_METEO_DIRECT_URL}?latitude=${lat}&longitude=${lon}` +
    `&current=${CURRENT_FIELDS}&daily=${DAILY_FIELDS}&forecast_days=3` +
    '&wind_speed_unit=kmh&timezone=auto';
  const directJson = await fetchJsonWithAttemptTimeout(directUrl, DIRECT_TIMEOUT_MS, externalSignal);
  const current = directJson?.current as Record<string, unknown> | undefined;
  if (!directJson || !current || typeof current !== 'object') return null;

  const utcOffsetSeconds = toFiniteNumber(directJson.utc_offset_seconds);
  const dailyForecast = parseDailyForecast(directJson.daily);
  const daily =
    directJson.daily && typeof directJson.daily === 'object' ? (directJson.daily as Record<string, unknown>) : null;
  const isDayRaw = toFiniteNumber(current.is_day);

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
      observedTimeUtc: normalizeUtcIso(current.time, utcOffsetSeconds ?? 0),
      timezone: directJson.timezone,
      timezoneAbbreviation: directJson.timezone_abbreviation,
      utcOffsetSeconds,
      isDay: isDayRaw === null ? null : isDayRaw === 1,
      dailyHighC: dailyForecast[0]?.tempMaxC ?? null,
      dailyLowC: dailyForecast[0]?.tempMinC ?? null,
      sunriseLocal: daily ? firstOf(daily.sunrise) : null,
      sunsetLocal: daily ? firstOf(daily.sunset) : null,
      dailyForecast,
    },
    lat,
    lon,
  );
}
