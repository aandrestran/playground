import { metric } from '@vercel/functions';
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
        'Cache-Control': 'public, s-maxage=86400',
      },
    });
  }

  const upstream =
    `${OPEN_METEO_BASE}?latitude=${lat}&longitude=${lon}` +
    `&current=${CURRENT_FIELDS}` +
    `&daily=${DAILY_FIELDS}&forecast_days=3` +
    '&wind_speed_unit=kmh&timezone=auto';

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

    const weather = parseOpenMeteoForecast(await res.json(), lat, lon);
    if (!weather) {
      metric('weather.fetch', 1, { outcome: 'error' });
      metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome: 'error' });
      return Response.json(
        { error: 'Unexpected Open-Meteo response payload' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    metric('weather.fetch', 1, { outcome: 'success' });
    metric('weather.duration_ms', Math.round(performance.now() - startedAt), { outcome: 'success' });

    return Response.json(weather, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' },
    });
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
