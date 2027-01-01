import { metric } from '@vercel/functions';
import { nowIso, nowMs } from './_lib/clock.js';
import { fetchJson } from './_lib/http.js';
import { ORBIT_NORAD_IDS, celestrakOrbitUrl, parseOrbit, type OrbitRecord } from './_lib/orbitCore.js';

const UPSTREAM_TIMEOUT_MS = 5000;

interface OrbitsFetchResult {
  orbits: OrbitRecord[];
  fetchedAtIso: string;
}

let inFlightOrbits: Promise<OrbitsFetchResult> | null = null;

function fetchOrbits(): Promise<OrbitsFetchResult> {
  if (!inFlightOrbits) {
    inFlightOrbits = Promise.all(
      ORBIT_NORAD_IDS.map(async (id) =>
        parseOrbit(await fetchJson(celestrakOrbitUrl(id), { timeoutMs: UPSTREAM_TIMEOUT_MS }), id, nowMs()),
      ),
    )
      .then((orbits) => ({ orbits: orbits.filter((orbit) => orbit !== null), fetchedAtIso: nowIso() }))
      .finally(() => {
        inFlightOrbits = null;
      });
  }
  return inFlightOrbits;
}

export async function GET(request?: Request): Promise<Response> {
  if (request) {
    const url = new URL(request.url);
    if (url.search !== '') {
      return new Response(null, {
        status: 308,
        headers: {
          Location: '/api/orbits',
          'Cache-Control': 'public, max-age=3600, s-maxage=86400',
        },
      });
    }
  }

  const startedAt = performance.now();
  const { orbits, fetchedAtIso } = await fetchOrbits();

  const isComplete = orbits.length === ORBIT_NORAD_IDS.length;
  const outcome = isComplete ? 'success' : orbits.length > 0 ? 'partial' : 'error';
  metric('orbits.fetch', 1, { outcome });
  metric('orbits.duration_ms', Math.round(performance.now() - startedAt), { outcome });

  if (orbits.length === 0) {
    return Response.json(
      { error: 'Unable to reach CelesTrak for satellite orbits' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return Response.json(
    { orbits, fetchedAtIso },
    {
      headers: {
        // CelesTrak has nothing newer for two hours, and a record a few hours old still places a satellite closely.
        'Cache-Control': isComplete
          ? 'public, max-age=3600, s-maxage=7200, stale-while-revalidate=21600, stale-if-error=86400'
          : 'public, s-maxage=300, stale-while-revalidate=600',
      },
    },
  );
}
