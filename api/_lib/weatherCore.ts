/**
 * Pure Open-Meteo forecast helpers shared by `api/weather.ts` (server) and
 * `src/services/weatherService.ts` (browser direct fallback). No runtime imports.
 */
import type { DailyWeatherDay } from '../../src/types/terra';

/** `daily=` fields requested in the single Open-Meteo forecast call (3-day outlook). */
export const DAILY_FIELDS =
  'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max';

export const CURRENT_FIELDS =
  'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,is_day';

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

export function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Converts an Open-Meteo timestamp to a UTC ISO string. Zoned inputs are used as-is; zone-less local
 * wall-clock inputs (`timezone=auto`) are shifted by `utcOffsetSeconds` (0 for legacy `timezone=GMT`).
 */
export function normalizeUtcIso(raw: unknown, utcOffsetSeconds = 0): string {
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim().replace(' ', 'T');
    const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed);
    const parsed = Date.parse(hasZone ? trimmed : `${trimmed}Z`);
    if (Number.isFinite(parsed)) {
      const offsetMs = hasZone || !Number.isFinite(utcOffsetSeconds) ? 0 : utcOffsetSeconds * 1000;
      return new Date(parsed - offsetMs).toISOString();
    }
  }
  return new Date().toISOString();
}

/** Validates a location-local wall-clock string as `YYYY-MM-DDTHH:mm` (null otherwise). */
export function localWallClock(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(raw.trim());
  return m ? `${m[1]}T${m[2]}` : null;
}

function firstOf(val: unknown): unknown {
  return Array.isArray(val) ? val[0] : undefined;
}

/** Open-Meteo starts at the location's calendar day. Keep that date even if its data is incomplete. */
export function parseDailyOutlook(daily: unknown) {
  const raw = daily && typeof daily === 'object' ? daily as Record<string, unknown> : {};
  const date = firstOf(raw.time);
  const forecastDateLocal = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
  const dailyForecast = parseDailyForecast(raw);
  const today = dailyForecast.find((day) => day.date === forecastDateLocal);
  return {
    forecastDateLocal,
    dailyHighC: today?.tempMaxC ?? null,
    dailyLowC: today?.tempMinC ?? null,
    sunriseLocal: localWallClock(firstOf(raw.sunrise)),
    sunsetLocal: localWallClock(firstOf(raw.sunset)),
    dailyForecast,
  };
}

/** Parses Open-Meteo `daily` arrays into ≤3 days; days missing a code or temps are skipped. */
export function parseDailyForecast(daily: unknown, maxDays = 3): DailyWeatherDay[] {
  if (!daily || typeof daily !== 'object') return [];
  const d = daily as Record<string, unknown>;
  const times = Array.isArray(d.time) ? d.time : [];
  const at = (key: string, i: number): unknown => (Array.isArray(d[key]) ? (d[key] as unknown[])[i] : undefined);
  const out: DailyWeatherDay[] = [];
  for (let i = 0; i < times.length && out.length < maxDays; i += 1) {
    const date = typeof times[i] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(times[i] as string) ? (times[i] as string) : null;
    const weatherCode = toFiniteNumber(at('weather_code', i));
    const tempMaxC = toFiniteNumber(at('temperature_2m_max', i));
    const tempMinC = toFiniteNumber(at('temperature_2m_min', i));
    if (!date || weatherCode === null || tempMaxC === null || tempMinC === null) continue;
    out.push({
      date,
      weatherCode,
      condition: describeWmoWeatherCode(weatherCode),
      tempMaxC,
      tempMinC,
      uvIndexMax: toFiniteNumber(at('uv_index_max', i)),
      precipProbMax: toFiniteNumber(at('precipitation_probability_max', i)),
    });
  }
  return out;
}
