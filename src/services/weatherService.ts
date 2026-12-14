import { degreesToCompass } from '@/engine/math/geo';
import type { SurfaceWeather } from '@/types/terra';

const SAME_ORIGIN_WEATHER_URL = '/api/weather';
const OPEN_METEO_DIRECT_URL = 'https://api.open-meteo.com/v1/forecast';
const REQUEST_TIMEOUT_MS = 8500;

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

function hydrateWeather(raw: Record<string, unknown>, lat: number, lon: number): SurfaceWeather | null {
  const temperatureC = Number(raw.temperatureC);
  const apparentTempC = Number(raw.apparentTempC);
  const humidityPct = Number(raw.humidityPct);
  const weatherCode = Number(raw.weatherCode);
  const cloudCoverPct = Number(raw.cloudCoverPct);
  const pressureHpa = Number(raw.pressureHpa);
  const windSpeedKmh = Number(raw.windSpeedKmh);
  const windDirectionDeg = Number(raw.windDirectionDeg);

  if (!Number.isFinite(temperatureC) || !Number.isFinite(windSpeedKmh)) return null;

  return {
    lat,
    lon,
    temperatureC,
    apparentTempC: Number.isFinite(apparentTempC) ? apparentTempC : temperatureC,
    humidityPct: Number.isFinite(humidityPct) ? humidityPct : 0,
    weatherCode: Number.isFinite(weatherCode) ? weatherCode : 0,
    conditionLabel: describeWmoWeatherCode(Number.isFinite(weatherCode) ? weatherCode : 0),
    cloudCoverPct: Number.isFinite(cloudCoverPct) ? cloudCoverPct : 0,
    pressureHpa: Number.isFinite(pressureHpa) ? pressureHpa : 1013,
    windSpeedKmh,
    windDirectionDeg: Number.isFinite(windDirectionDeg) ? windDirectionDeg : 0,
    windCompass: degreesToCompass(Number.isFinite(windDirectionDeg) ? windDirectionDeg : 0),
    observedTimeUtc:
      typeof raw.observedTimeUtc === 'string' ? raw.observedTimeUtc : new Date().toISOString(),
  };
}

/**
 * Fetches live surface weather for a clicked Earth coordinate.
 * Prefers /api/weather (0.1° edge-cached Vercel Function) with automatic direct Open-Meteo fallback.
 */
export async function fetchSurfaceWeather(
  latDeg: number,
  lonDeg: number,
  externalSignal?: AbortSignal,
): Promise<SurfaceWeather | null> {
  const lat = Math.round(latDeg * 10) / 10 || 0;
  const lon = Math.round(lonDeg * 10) / 10 || 0;

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    try {
      const proxyRes = await fetch(
        `${SAME_ORIGIN_WEATHER_URL}?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
        { signal: controller.signal },
      );
      if (proxyRes.ok) {
        const json = (await proxyRes.json()) as Record<string, unknown>;
        const parsed = hydrateWeather(json, lat, lon);
        if (parsed) return parsed;
      }
    } catch {
      // Fall through to direct Open-Meteo if same-origin /api/weather fails or returns HTML
    }

    if (controller.signal.aborted) return null;

    // Fallback to direct Open-Meteo API if deployed without /api backend
    const directUrl =
      `${OPEN_METEO_DIRECT_URL}?latitude=${lat}&longitude=${lon}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m' +
      '&wind_speed_unit=kmh&timezone=GMT';
    const directRes = await fetch(directUrl, { signal: controller.signal });
    if (!directRes.ok) return null;
    const data = (await directRes.json()) as Record<string, unknown>;
    const current = data.current as Record<string, unknown> | undefined;
    if (!current) return null;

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
        observedTimeUtc:
          typeof current.time === 'string' ? `${current.time}Z` : new Date().toISOString(),
      },
      lat,
      lon,
    );
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
