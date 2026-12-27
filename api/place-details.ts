import { metric } from '@vercel/functions';
import {
  TERRA_USER_AGENT,
  aggregatePlaceDetails,
  canonicalDetailsQueryString,
  createJsonFetcher,
  normalizeDetailsParams,
} from './_lib/placeCore.js';

const UPSTREAM_TIMEOUT_MS = 5000;

type DetailsOutcome = 'success' | 'partial' | 'empty' | 'error';
type DetailsMode = 'title' | 'reverse';

function recordDetailsMetrics(outcome: DetailsOutcome, mode: DetailsMode, startedAt: number): void {
  metric('place_details.fetch', 1, { outcome, mode });
  metric('place_details.duration_ms', Math.round(performance.now() - startedAt), { outcome, mode });
}

/**
 * GET /api/place-details?title=<slug>&lat=<0.01>&lon=<0.01>&qid=<Q..>&cc=<ISO2>  (place mode)
 * GET /api/place-details?lat=<0.01>&lon=<0.01>                                   (globe-click reverse mode)
 * Wikipedia REST summary + filtered media-list gallery + MediaWiki geosearch nearby (≤10 km) + Wikidata facts.
 * 400 (no-store) on invalid params; 308 to the canonical 0.01°-snapped, fixed-order query; 200 edge-cached 12 h.
 * `details: null` is a normal 200 (open ocean / nothing notable within 10 km / disambiguation).
 */
export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const sp = url.searchParams;
  const params = normalizeDetailsParams({
    title: sp.get('title'),
    lat: sp.get('lat'),
    lon: sp.get('lon'),
    qid: sp.get('qid'),
    cc: sp.get('cc'),
  });
  if (!params) {
    return Response.json(
      {
        error:
          'Provide a valid title (1-160 chars) and/or lat [-90, 90] + lon [-180, 180]; optional qid=Q123, cc=ISO2',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const canonicalSearch = canonicalDetailsQueryString(params);
  if (url.search !== canonicalSearch) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `/api/place-details${canonicalSearch}`,
        'Cache-Control': 'public, max-age=3600, s-maxage=86400',
      },
    });
  }

  const mode: DetailsMode = params.title !== undefined ? 'title' : 'reverse';
  try {
    const getJson = createJsonFetcher({
      timeoutMs: UPSTREAM_TIMEOUT_MS,
      headers: { 'User-Agent': TERRA_USER_AGENT, 'Api-User-Agent': TERRA_USER_AGENT, Accept: 'application/json' },
    });
    const { response, failed } = await aggregatePlaceDetails(params, getJson);
    if (failed) {
      recordDetailsMetrics('error', mode, startedAt);
      return Response.json(
        { error: 'Wikipedia upstream unavailable' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const outcome: DetailsOutcome = !response.details ? 'empty' : response.partial ? 'partial' : 'success';
    recordDetailsMetrics(outcome, mode, startedAt);
    return Response.json(response, {
      headers: {
        'Cache-Control': response.partial
          ? 'public, s-maxage=300, stale-while-revalidate=3600'
          : 'public, max-age=300, s-maxage=43200, stale-while-revalidate=86400, stale-if-error=86400',
      },
    });
  } catch {
    recordDetailsMetrics('error', mode, startedAt);
    return Response.json(
      { error: 'Place details failed' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
