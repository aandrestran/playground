/**
 * Open-Meteo forecast parsing shared by `api/weather.ts` (server) and `src/services/weatherService.ts`
 * (browser). No runtime imports from `src/`.
 *
 * A value the provider did not send stays null, and nothing here reads the clock.
 */
import type { DailyWeatherDay, SurfaceWeather } from '../../src/types/terra';
import { normalizeUtcIso, optionalString, record, toFiniteNumber } from './json.js';

/** `daily=` fields requested in the single Open-Meteo forecast call (3-day outlook). */
export const DAILY_FIELDS =
  'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max';

export const CURRENT_FIELDS =
  'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,is_day';

/** The condition a WMO weather interpretation code names, or null for a code outside the WMO table. */
export function describeWmoWeatherCode(code: number | null): string | null {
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
      return null;
  }
}

/** Validates a location-local calendar date as `YYYY-MM-DD` (null otherwise). */
function localDate(raw: unknown): string | null {
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}


/** Open-Meteo sends `is_day` as 1 or 0. */
function dayFlag(raw: unknown): boolean | null {
  const flag = toFiniteNumber(raw);
  return flag === 1 ? true : flag === 0 ? false : null;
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

const MS_PER_DAY = 86_400_000;

/**
 * A sunrise or sunset wall-clock string, dropping legacy Unix-epoch placeholders
 * (`1970-01-01T…`, or `1969-12-31T…` west of Greenwich).
 */
function sunEventLocal(raw: unknown): string | null {
  const local = localWallClock(raw);
  return local && !local.startsWith('1970-01-01T') && !local.startsWith('1969-12-31T') ? local : null;
}

/**
 * Today's sunrise and sunset. Current Open-Meteo marks polar night with two identical local
 * midnights (`YYYY-MM-DDT00:00`) and polar day with consecutive local midnights (24 h apart).
 */
function sunEventsLocal(rawSunrise: unknown, rawSunset: unknown): {
  sunriseLocal: string | null;
  sunsetLocal: string | null;
} {
  const sunriseLocal = sunEventLocal(rawSunrise);
  const sunsetLocal = sunEventLocal(rawSunset);
  if (sunriseLocal?.endsWith('T00:00') && sunsetLocal?.endsWith('T00:00')) {
    const spanMs = Date.parse(`${sunsetLocal}Z`) - Date.parse(`${sunriseLocal}Z`);
    if (spanMs === 0 || spanMs === MS_PER_DAY) return { sunriseLocal: null, sunsetLocal: null };
  }
  return { sunriseLocal, sunsetLocal };
}

/** Open-Meteo starts at the location's calendar day. Keep that date even if its data is incomplete. */
export function parseDailyOutlook(daily: unknown) {
  const raw = record(daily) ?? {};
  const forecastDateLocal = localDate(firstOf(raw.time));
  const dailyForecast = parseDailyForecast(raw);
  const today = dailyForecast.find((day) => day.date === forecastDateLocal);
  return {
    forecastDateLocal,
    dailyHighC: today?.tempMaxC ?? null,
    dailyLowC: today?.tempMinC ?? null,
    ...sunEventsLocal(firstOf(raw.sunrise), firstOf(raw.sunset)),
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
    const day = forecastDay({
      date: times[i],
      weatherCode: at('weather_code', i),
      tempMaxC: at('temperature_2m_max', i),
      tempMinC: at('temperature_2m_min', i),
      uvIndexMax: at('uv_index_max', i),
      precipProbMax: at('precipitation_probability_max', i),
    });
    if (day) out.push(day);
  }
  return out;
}

/** One outlook day, or null when its date, weather code or temperatures are missing. */
function forecastDay(raw: Record<string, unknown>): DailyWeatherDay | null {
  const date = localDate(raw.date);
  const weatherCode = toFiniteNumber(raw.weatherCode);
  const tempMaxC = toFiniteNumber(raw.tempMaxC);
  const tempMinC = toFiniteNumber(raw.tempMinC);
  if (!date || weatherCode === null || tempMaxC === null || tempMinC === null) return null;
  return {
    date,
    weatherCode,
    tempMaxC,
    tempMinC,
    uvIndexMax: toFiniteNumber(raw.uvIndexMax),
    precipProbMax: toFiniteNumber(raw.precipProbMax),
  };
}

/**
 * Reads an Open-Meteo forecast response for the cell at `lat`, `lon`. Null when the current
 * temperature or wind speed is missing.
 */
export function parseOpenMeteoForecast(data: unknown, lat: number, lon: number): SurfaceWeather | null {
  const root = record(data);
  const current = record(root?.current);
  if (!root || !current) return null;
  const temperatureC = toFiniteNumber(current.temperature_2m);
  const windSpeedKmh = toFiniteNumber(current.wind_speed_10m);
  if (temperatureC === null || windSpeedKmh === null) return null;
  const utcOffsetSeconds = toFiniteNumber(root.utc_offset_seconds);
  return {
    lat,
    lon,
    temperatureC,
    apparentTempC: toFiniteNumber(current.apparent_temperature),
    humidityPct: toFiniteNumber(current.relative_humidity_2m),
    weatherCode: toFiniteNumber(current.weather_code),
    cloudCoverPct: toFiniteNumber(current.cloud_cover),
    pressureHpa: toFiniteNumber(current.surface_pressure),
    windSpeedKmh,
    windDirectionDeg: toFiniteNumber(current.wind_direction_10m),
    observedTimeUtc: normalizeUtcIso(current.time, utcOffsetSeconds),
    timezone: optionalString(root.timezone),
    timezoneAbbreviation: optionalString(root.timezone_abbreviation),
    utcOffsetSeconds,
    isDay: dayFlag(current.is_day),
    ...parseDailyOutlook(root.daily),
  };
}

/** Reads `/api/weather`'s JSON, which is `parseOpenMeteoForecast`'s result for the same cell. */
export function readWeatherResponse(data: unknown, lat: number, lon: number): SurfaceWeather | null {
  const raw = record(data);
  if (!raw) return null;
  const temperatureC = toFiniteNumber(raw.temperatureC);
  const windSpeedKmh = toFiniteNumber(raw.windSpeedKmh);
  if (temperatureC === null || windSpeedKmh === null) return null;
  const days = Array.isArray(raw.dailyForecast) ? raw.dailyForecast : [];
  return {
    lat,
    lon,
    temperatureC,
    apparentTempC: toFiniteNumber(raw.apparentTempC),
    humidityPct: toFiniteNumber(raw.humidityPct),
    weatherCode: toFiniteNumber(raw.weatherCode),
    cloudCoverPct: toFiniteNumber(raw.cloudCoverPct),
    pressureHpa: toFiniteNumber(raw.pressureHpa),
    windSpeedKmh,
    windDirectionDeg: toFiniteNumber(raw.windDirectionDeg),
    observedTimeUtc: normalizeUtcIso(raw.observedTimeUtc, null),
    timezone: optionalString(raw.timezone),
    timezoneAbbreviation: optionalString(raw.timezoneAbbreviation),
    utcOffsetSeconds: toFiniteNumber(raw.utcOffsetSeconds),
    isDay: typeof raw.isDay === 'boolean' ? raw.isDay : null,
    forecastDateLocal: localDate(raw.forecastDateLocal),
    dailyHighC: toFiniteNumber(raw.dailyHighC),
    dailyLowC: toFiniteNumber(raw.dailyLowC),
    ...sunEventsLocal(raw.sunriseLocal, raw.sunsetLocal),
    dailyForecast: days
      .map((day) => record(day))
      .map((day) => (day ? forecastDay(day) : null))
      .filter((day): day is DailyWeatherDay => day !== null)
      .slice(0, 3),
  };
}
