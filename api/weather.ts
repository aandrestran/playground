import { metric } from '@vercel/functions';
import { fetchJson } from './_lib/http.js';
import { CURRENT_FIELDS, DAILY_FIELDS, parseOpenMeteoForecast } from './_lib/weatherCore.js';

const OPEN_METEO_BASE = 'https://api.open-meteo.com/v1/forecast';
const UPSTREAM_TIMEOUT_MS = 5000;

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
        'Cache-Control': 'public, max-age=3600, s-maxage=86400',
      },
    });
  }

  const upstream =
    `${OPEN_METEO_BASE}?latitude=${lat}&longitude=${lon}` +
    `&current=${CURRENT_FIELDS}` +
    `&daily=${DAILY_FIELDS}&forecast_days=3` +
    '&wind_speed_unit=kmh&timezone=auto';

  const weather = parseOpenMeteoForecast(await fetchJson(upstream, { timeoutMs: UPSTREAM_TIMEOUT_MS }), lat, lon);
  const outcome = weather ? 'success' : 'error';
  metric('weather.fetch', 1, { outcome });
  metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome });
  if (!weather) {
    return Response.json(
      { error: 'Open-Meteo weather upstream unavailable' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return Response.json(weather, {
    headers: { 'Cache-Control': 'public, max-age=180, s-maxage=300, stale-while-revalidate=600, stale-if-error=1800' },
  });
}
