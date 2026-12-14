import { metric } from '@vercel/functions';

const OPEN_METEO_BASE = 'https://api.open-meteo.com/v1/forecast';
const UPSTREAM_TIMEOUT_MS = 5000;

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

  // Round to 0.1° (~11 km) grid cells and canonicalize query string for high Edge CDN hit rates
  const lat = Math.round(latNum * 10) / 10 || 0;
  const lon = Math.round(lonNum * 10) / 10 || 0;
  const canonicalSearch = `?lat=${lat}&lon=${lon}`;
  if (url.search !== canonicalSearch) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `/api/weather${canonicalSearch}`,
        'Cache-Control': 'public, s-maxage=86400',
      },
    });
  }

  const upstream =
    `${OPEN_METEO_BASE}?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m' +
    '&wind_speed_unit=kmh&timezone=GMT';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(upstream, { signal: controller.signal });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      metric('weather.fetch', 1, { outcome: 'error' });
      metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome: 'error' });
      return Response.json(
        { error: `Open-Meteo returned HTTP ${res.status}` },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const data = (await res.json()) as Record<string, unknown>;
    const current = data.current as Record<string, unknown> | undefined;
    const temperatureC = current && typeof current === 'object' ? toFiniteNumber(current.temperature_2m) : null;
    const windSpeedKmh = current && typeof current === 'object' ? toFiniteNumber(current.wind_speed_10m) : null;
    if (!current || typeof current !== 'object' || temperatureC === null || windSpeedKmh === null) {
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
        apparentTempC: toFiniteNumber(current.apparent_temperature) ?? temperatureC,
        humidityPct: toFiniteNumber(current.relative_humidity_2m) ?? 0,
        weatherCode: toFiniteNumber(current.weather_code) ?? 0,
        cloudCoverPct: toFiniteNumber(current.cloud_cover) ?? 0,
        pressureHpa: toFiniteNumber(current.surface_pressure) ?? 1013,
        windSpeedKmh,
        windDirectionDeg: toFiniteNumber(current.wind_direction_10m) ?? 0,
        observedTimeUtc: normalizeUtcIso(current.time),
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
