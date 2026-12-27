import { metric } from '@vercel/functions';
import {
  TERRA_USER_AGENT,
  aggregatePlaceSearch,
  canonicalSearchQueryString,
  createJsonFetcher,
  normalizeSearchQuery,
} from './_lib/placeCore.js';

const UPSTREAM_TIMEOUT_MS = 5000;

type SearchOutcome = 'success' | 'partial' | 'empty' | 'error';

function recordSearchMetrics(outcome: SearchOutcome, startedAt: number): void {
  metric('place_search.fetch', 1, { outcome });
  metric('place_search.duration_ms', Math.round(performance.now() - startedAt), { outcome });
}

/**
 * GET /api/place-search?q=<query>
 * Parallel Open-Meteo Geocoding + MediaWiki generator=search (Earth-globe only), merged within 25 km.
 * 400 (no-store) for q outside 2..80 chars; 308 to the canonical lowercase `?q=`; 200 edge-cached 1 h.
 */
export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const query = normalizeSearchQuery(url.searchParams.get('q'));
  if (!query) {
    return Response.json(
      { error: 'Query parameter q (2-80 characters) is required' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const canonicalSearch = canonicalSearchQueryString(query);
  if (url.search !== canonicalSearch) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `/api/place-search${canonicalSearch}`,
        'Cache-Control': 'public, max-age=3600, s-maxage=86400',
      },
    });
  }

  try {
    const getJson = createJsonFetcher({
      timeoutMs: UPSTREAM_TIMEOUT_MS,
      headers: { 'User-Agent': TERRA_USER_AGENT, 'Api-User-Agent': TERRA_USER_AGENT, Accept: 'application/json' },
    });
    const { response, failed } = await aggregatePlaceSearch(query, getJson);
    if (failed) {
      recordSearchMetrics('error', startedAt);
      return Response.json(
        { error: 'Place search upstreams unavailable' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const outcome: SearchOutcome = response.results.length === 0 ? 'empty' : response.partial ? 'partial' : 'success';
    recordSearchMetrics(outcome, startedAt);
    return Response.json(response, {
      headers: {
        // Partial (one upstream down) answers are cached briefly so a recovered upstream is picked up quickly.
        'Cache-Control': response.partial
          ? 'public, s-maxage=120, stale-while-revalidate=600'
          : 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400',
      },
    });
  } catch {
    recordSearchMetrics('error', startedAt);
    return Response.json(
      { error: 'Place search failed' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
