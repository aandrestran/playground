import { metric } from '@vercel/functions';

const NOAA_OVATION_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const NOAA_KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';
const UPSTREAM_TIMEOUT_MS = 10000;

interface CompactOvationPayload {
  'Observation Time': string;
  'Forecast Time': string;
  coordinates: [number, number, number][];
}

async function fetchUpstreamJson(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function compactOvationPayload(raw: unknown): CompactOvationPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const coords = obj.coordinates;
  if (!Array.isArray(coords)) return null;

  const activeCoords: [number, number, number][] = [];
  for (let i = 0; i < coords.length; i++) {
    const pt = coords[i];
    if (!Array.isArray(pt) || pt.length < 3) continue;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    const prob = Number(pt[2]);
    if (Number.isFinite(lon) && Number.isFinite(lat) && Number.isFinite(prob) && prob > 0) {
      activeCoords.push([lon, lat, Math.round(prob)]);
    }
  }

  const nowIso = new Date().toISOString();
  return {
    'Observation Time':
      typeof obj['Observation Time'] === 'string' ? obj['Observation Time'] : nowIso,
    'Forecast Time':
      typeof obj['Forecast Time'] === 'string' ? obj['Forecast Time'] : nowIso,
    coordinates: activeCoords,
  };
}

function isValidKpValue(raw: unknown): boolean {
  let num: number;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    num = Number(raw);
  } else {
    return false;
  }
  return Number.isFinite(num) && num >= 0 && num <= 9;
}

function extractLatestKpList(raw: unknown): unknown[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  for (let i = raw.length - 1; i >= 0; i--) {
    const entry = raw[i];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>;
      if (isValidKpValue(rec.Kp ?? rec.kp ?? rec.kp_index)) {
        return [entry];
      }
    } else if (Array.isArray(entry) && entry.length >= 2) {
      if (isValidKpValue(entry[1])) {
        return [entry];
      }
    }
  }
  return null;
}

interface SpaceWeatherFetchResult {
  ovation: CompactOvationPayload | null;
  kp: unknown[] | null;
  fetchedAtIso: string;
}

let inFlightSpaceWeather: Promise<SpaceWeatherFetchResult> | null = null;

function fetchSpaceWeatherBundle(): Promise<SpaceWeatherFetchResult> {
  if (!inFlightSpaceWeather) {
    inFlightSpaceWeather = Promise.all([
      fetchUpstreamJson(NOAA_OVATION_URL),
      fetchUpstreamJson(NOAA_KP_URL),
    ])
      .then(([ovationRaw, kpRaw]) => ({
        ovation: compactOvationPayload(ovationRaw),
        kp: extractLatestKpList(kpRaw),
        fetchedAtIso: new Date().toISOString(),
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
          'Cache-Control': 'public, s-maxage=86400',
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
          ? 'public, s-maxage=300, stale-while-revalidate=600'
          : 'public, s-maxage=30, stale-while-revalidate=60',
      },
    },
  );
}
