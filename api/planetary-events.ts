import { metric } from '@vercel/functions';
import { nowIso } from './_lib/clock.js';
import { fetchJson } from './_lib/http.js';
import {
  EONET_STORMS_URL,
  EONET_WILDFIRES_URL,
  USGS_QUAKES_URL,
  mergeNaturalEventLists,
  parseEonetEvents,
  parseUsgsQuakes,
  type PlanetaryEventFeeds,
} from './_lib/planetaryEventsCore.js';

const UPSTREAM_TIMEOUT_MS = 10000;

interface PlanetaryEventsFetchResult extends PlanetaryEventFeeds {
  fetchedAtIso: string;
}

let inFlightEvents: Promise<PlanetaryEventsFetchResult> | null = null;

function fetchEventsBundle(): Promise<PlanetaryEventsFetchResult> {
  if (!inFlightEvents) {
    inFlightEvents = Promise.all([
      fetchJson(USGS_QUAKES_URL, { timeoutMs: UPSTREAM_TIMEOUT_MS }),
      fetchJson(EONET_STORMS_URL, { timeoutMs: UPSTREAM_TIMEOUT_MS }),
      fetchJson(EONET_WILDFIRES_URL, { timeoutMs: UPSTREAM_TIMEOUT_MS }),
    ])
      .then(([usgsRaw, stormsRaw, wildfiresRaw]) => ({
        earthquakes: parseUsgsQuakes(usgsRaw),
        naturalEvents: mergeNaturalEventLists(parseEonetEvents(stormsRaw), parseEonetEvents(wildfiresRaw)),
        fetchedAtIso: nowIso(),
      }))
      .finally(() => {
        inFlightEvents = null;
      });
  }
  return inFlightEvents;
}

export async function GET(request?: Request): Promise<Response> {
  if (request) {
    const url = new URL(request.url);
    if (url.search !== '') {
      return new Response(null, {
        status: 308,
        headers: {
          Location: '/api/planetary-events',
          'Cache-Control': 'public, max-age=3600, s-maxage=86400',
        },
      });
    }
  }

  const startedAt = performance.now();
  const { earthquakes, naturalEvents, fetchedAtIso } = await fetchEventsBundle();

  const outcome =
    earthquakes && naturalEvents
      ? 'success'
      : earthquakes || naturalEvents
        ? 'partial'
        : 'error';
  metric('planetary_events.fetch', 1, { outcome });
  metric('planetary_events.duration_ms', Math.round(performance.now() - startedAt), { outcome });

  if (!earthquakes && !naturalEvents) {
    return Response.json(
      { error: 'Unable to reach USGS or NASA EONET planetary event feeds' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const isComplete = earthquakes !== null && naturalEvents !== null;
  return Response.json(
    {
      earthquakes,
      naturalEvents,
      fetchedAtIso,
    },
    {
      headers: {
        'Cache-Control': isComplete
          ? 'public, max-age=180, s-maxage=300, stale-while-revalidate=3600, stale-if-error=7200'
          : 'public, s-maxage=30, stale-while-revalidate=60',
      },
    },
  );
}
