import { metric } from '@vercel/functions';
import { nowIso } from './_lib/clock.js';
import { fetchJson } from './_lib/http.js';
import {
  NOAA_KP_URL,
  NOAA_OVATION_URL,
  compactOvation,
  latestKpRows,
  type CompactOvation,
} from './_lib/spaceWeatherCore.js';

const UPSTREAM_TIMEOUT_MS = 10000;

interface SpaceWeatherFetchResult {
  ovation: CompactOvation | null;
  kp: unknown[] | null;
  fetchedAtIso: string;
}

let inFlightSpaceWeather: Promise<SpaceWeatherFetchResult> | null = null;

function fetchSpaceWeatherBundle(): Promise<SpaceWeatherFetchResult> {
  if (!inFlightSpaceWeather) {
    inFlightSpaceWeather = Promise.all([
      fetchJson(NOAA_OVATION_URL, { timeoutMs: UPSTREAM_TIMEOUT_MS }),
      fetchJson(NOAA_KP_URL, { timeoutMs: UPSTREAM_TIMEOUT_MS }),
    ])
      .then(([ovationRaw, kpRaw]) => ({
        ovation: compactOvation(ovationRaw),
        kp: latestKpRows(kpRaw),
        fetchedAtIso: nowIso(),
      }))
      .finally(() => {
        inFlightSpaceWeather = null;
      });
  }
  return inFlightSpaceWeather;
}

export async function GET(request?: Request): Promise<Response> {
  if (request) {
    const url = new URL(request.url);
    if (url.search !== '') {
      return new Response(null, {
        status: 308,
        headers: {
          Location: '/api/space-weather',
          'Cache-Control': 'public, max-age=3600, s-maxage=86400',
        },
      });
    }
  }

  const startedAt = performance.now();
  const { ovation, kp, fetchedAtIso } = await fetchSpaceWeatherBundle();

  const outcome = ovation && kp ? 'success' : ovation || kp ? 'partial' : 'error';
  metric('noaa.space_weather.fetch', 1, { outcome });
  metric('noaa.space_weather.duration_ms', Math.round(performance.now() - startedAt), { outcome });

  if (!ovation && !kp) {
    return Response.json(
      { error: 'Unable to reach NOAA SWPC space-weather feeds' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const isComplete = ovation !== null && kp !== null;
  return Response.json(
    {
      ovation,
      kp,
      fetchedAtIso,
    },
    {
      headers: {
        'Cache-Control': isComplete
          ? 'public, max-age=180, s-maxage=300, stale-while-revalidate=600, stale-if-error=3600'
          : 'public, s-maxage=30, stale-while-revalidate=60',
      },
    },
  );
}
