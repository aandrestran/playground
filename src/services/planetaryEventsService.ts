import { fetchJson } from '../../api/_lib/http.js';
import {
  EONET_STORMS_URL,
  EONET_WILDFIRES_URL,
  USGS_QUAKES_URL,
  mergeNaturalEventLists,
  parseEonetEvents,
  parseUsgsQuakes,
  readPlanetaryEventsResponse,
  type PlanetaryEventFeeds,
} from '../../api/_lib/planetaryEventsCore.js';

const SAME_ORIGIN_EVENTS_URL = '/api/planetary-events';
const REQUEST_TIMEOUT_MS = 12000;

export type MagnitudeTier = 'minor' | 'moderate' | 'strong';

export function classifyMagnitudeTier(mag: number): MagnitudeTier {
  if (mag >= 5.5) return 'strong';
  if (mag >= 4.0) return 'moderate';
  return 'minor';
}

/**
 * Live USGS earthquakes and NASA EONET events: from the edge-cached `/api/planetary-events` route,
 * with any feed the route could not read fetched straight from its provider and parsed by the same
 * rules. A feed that failed both ways stays null rather than becoming an empty list; null when
 * neither feed could be read.
 */
export async function fetchLivePlanetaryEvents(): Promise<PlanetaryEventFeeds | null> {
  const route = readPlanetaryEventsResponse(await fetchJson(SAME_ORIGIN_EVENTS_URL, { timeoutMs: REQUEST_TIMEOUT_MS }));
  const routeQuakes = route?.earthquakes ?? null;
  const routeEvents = route?.naturalEvents ?? null;
  if (routeQuakes !== null && routeEvents !== null) return { earthquakes: routeQuakes, naturalEvents: routeEvents };

  const [usgsRaw, stormsRaw, wildfiresRaw] = await Promise.all([
    routeQuakes === null ? fetchJson(USGS_QUAKES_URL, { timeoutMs: REQUEST_TIMEOUT_MS }) : null,
    routeEvents === null ? fetchJson(EONET_STORMS_URL, { timeoutMs: REQUEST_TIMEOUT_MS }) : null,
    routeEvents === null ? fetchJson(EONET_WILDFIRES_URL, { timeoutMs: REQUEST_TIMEOUT_MS }) : null,
  ]);
  const earthquakes = routeQuakes ?? parseUsgsQuakes(usgsRaw);
  const naturalEvents = routeEvents ?? mergeNaturalEventLists(parseEonetEvents(stormsRaw), parseEonetEvents(wildfiresRaw));
  return earthquakes === null && naturalEvents === null ? null : { earthquakes, naturalEvents };
}
