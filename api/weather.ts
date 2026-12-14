import { metric } from '@vercel/functions';

const OPEN_METEO_BASE = 'https://api.open-meteo.com/v1/forecast';
const UPSTREAM_TIMEOUT_MS = 8500;

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const latRaw = url.searchParams.get('lat');
  const lonRaw = url.searchParams.get('lon');

  const latNum = latRaw !== null && latRaw.trim() !== '' ? Number(latRaw) : NaN;
  const lonNum = lonRaw !== null && lonRaw.trim() !== '' ? Number(lonRaw) : NaN;

  if (
    !Number.isFinite(latNum) ||
    !Number.isFinite(lonNum) ||
    latNum < -90 ||
    latNum > 90 ||
    lonNum < -180 ||
    lonNum > 180
  ) {
    return Response.json(
      { error: 'Valid lat [-90, 90] and lon [-180, 180] query parameters are required' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Round to 0.1° (~11 km) grid cells for high shared Edge CDN hit rates
  const lat = Math.round(latNum * 10) / 10 || 0;
  const lon = Math.round(lonNum * 10) / 10 || 0;

  const upstream =
    `${OPEN_METEO_BASE}?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m' +
    '&wind_speed_unit=kmh&timezone=GMT';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(upstream, { signal: controller.signal });
    if (!res.ok) {
      metric('weather.fetch', 1, { outcome: 'error' });
      metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome: 'error' });
      return Response.json(
        { error: `Open-Meteo returned HTTP ${res.status}` },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const data = (await res.json()) as Record<string, unknown>;
    const current = data.current as Record<string, unknown> | undefined;
    const temperatureC = current ? Number(current.temperature_2m) : NaN;
    const windSpeedKmh = current ? Number(current.wind_speed_10m) : NaN;
    if (
      !current ||
      typeof current !== 'object' ||
      current.temperature_2m === null ||
      current.wind_speed_10m === null ||
      !Number.isFinite(temperatureC) ||
      !Number.isFinite(windSpeedKmh)
    ) {
      metric('weather.fetch', 1, { outcome: 'error' });
      metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome: 'error' });
      return Response.json(
        { error: 'Unexpected Open-Meteo response payload' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    metric('weather.fetch', 1, { outcome: 'success' });
    metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome: 'success' });

    return Response.json(
      {
        lat,
        lon,
        temperatureC,
        apparentTempC: Number.isFinite(Number(current.apparent_temperature))
          ? Number(current.apparent_temperature)
          : temperatureC,
        humidityPct: Number.isFinite(Number(current.relative_humidity_2m))
          ? Number(current.relative_humidity_2m)
          : 0,
        weatherCode: Number.isFinite(Number(current.weather_code))
          ? Number(current.weather_code)
          : 0,
        cloudCoverPct: Number.isFinite(Number(current.cloud_cover))
          ? Number(current.cloud_cover)
          : 0,
        pressureHpa: Number.isFinite(Number(current.surface_pressure))
          ? Number(current.surface_pressure)
          : 1013,
        windSpeedKmh,
        windDirectionDeg: Number.isFinite(Number(current.wind_direction_10m))
          ? Number(current.wind_direction_10m)
          : 0,
        observedTimeUtc:
          typeof current.time === 'string' ? `${current.time}Z` : new Date().toISOString(),
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      },
    );
  } catch {
    metric('weather.fetch', 1, { outcome: 'error' });
    metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome: 'error' });
    return Response.json(
      { error: 'Open-Meteo weather upstream unavailable' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    clearTimeout(timer);
  }
}
