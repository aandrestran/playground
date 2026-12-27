/**
 * USGS earthquake and NASA EONET event parsing, shared by `api/planetary-events.ts` (server) and
 * `src/services/planetaryEventsService.ts` (browser), so the route and the direct fallback read a
 * provider's answer the same way. No runtime imports from `src/`.
 *
 * A value the provider did not send stays null, and nothing here reads the clock.
 */
import type { LiveEarthquake, LiveNaturalEvent, NaturalEventCategory } from '../../src/types/terra';
import { sanitizeHttpsUrl } from './http.js';
import { jsonNumber, normalizeUtcIso, optionalString, record } from './json.js';

export const USGS_QUAKES_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
/** EONET's volcano, storm and sea-ice categories. */
export const EONET_STORMS_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=volcanoes,severeStorms,seaLakeIce&limit=60';
export const EONET_WILDFIRES_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires&limit=60';

const USGS_HOME = 'https://earthquake.usgs.gov/';
const EONET_HOME = 'https://eonet.gsfc.nasa.gov/';
const MAX_QUAKES = 80;
const CATEGORIES: readonly NaturalEventCategory[] = ['volcanoes', 'severeStorms', 'wildfires', 'seaLakeIce'];

/** Both event feeds. A feed that could not be read is null, never an empty list. */
export interface PlanetaryEventFeeds {
  earthquakes: LiveEarthquake[] | null;
  naturalEvents: LiveNaturalEvent[] | null;
}

/** Longitude wrapped into [-180, 180]. One already in range is returned as is, so reading it again can't drift. */
function wrapLongitude(lon: number): number {
  if (lon >= -180 && lon <= 180) return lon;
  const out = ((((lon + 180) % 360) + 360) % 360) - 180;
  return out === -180 && lon > 0 ? 180 : out;
}

function round(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function latitude(raw: unknown): number | null {
  const lat = jsonNumber(raw);
  return lat !== null && lat >= -90 && lat <= 90 ? lat : null;
}

function category(raw: unknown): NaturalEventCategory | null {
  return CATEGORIES.find((c) => c === raw) ?? null;
}

/** USGS GeoJSON summary feed, strongest first, at most 80. Null if the answer is not a feature list. */
export function parseUsgsQuakes(raw: unknown): LiveEarthquake[] | null {
  const features = record(raw)?.features;
  if (!Array.isArray(features)) return null;
  const quakes = features
    .map((feature, i) => usgsQuake(record(feature), i))
    .filter((quake) => quake !== null);
  quakes.sort((a, b) => b.mag - a.mag || b.timeMs - a.timeMs);
  return quakes.slice(0, MAX_QUAKES);
}

function usgsQuake(feature: Record<string, unknown> | null, i: number): LiveEarthquake | null {
  const props = record(feature?.properties);
  const coords = record(feature?.geometry)?.coordinates;
  if (!feature || !props || !Array.isArray(coords) || coords.length < 2) return null;
  const lon = jsonNumber(coords[0]);
  const lat = latitude(coords[1]);
  const mag = jsonNumber(props.mag);
  const timeMs = jsonNumber(props.time);
  if (lon === null || lat === null || mag === null || timeMs === null) return null;
  const depthKm = jsonNumber(coords[2]);
  return {
    id: typeof feature.id === 'string' ? feature.id : `eq-${i}-${timeMs}`,
    mag: round(mag, 1),
    depthKm: depthKm === null ? null : Math.max(0, round(depthKm, 1)),
    lat: round(lat, 3),
    lon: round(wrapLongitude(lon), 3),
    place: optionalString(props.place) ?? 'Earthquake',
    timeMs,
    tsunami: Number(props.tsunami) === 1,
    url: sanitizeHttpsUrl(props.url) ?? USGS_HOME,
  };
}

/** EONET v3 events, each at its newest located geometry. Null if the answer is not an event list. */
export function parseEonetEvents(raw: unknown): LiveNaturalEvent[] | null {
  const events = record(raw)?.events;
  if (!Array.isArray(events)) return null;
  return events.map((event, i) => eonetEvent(record(event), i)).filter((event) => event !== null);
}

function eonetEvent(ev: Record<string, unknown> | null, i: number): LiveNaturalEvent | null {
  const cats = ev?.categories;
  const geoms = ev?.geometry;
  if (!ev || !Array.isArray(cats) || cats.length === 0 || !Array.isArray(geoms) || geoms.length === 0) return null;
  const kind = cats.map((c) => category(String(record(c)?.id ?? ''))).find((c) => c !== null);
  const latest = latestGeometry(geoms);
  if (!kind || !latest) return null;
  return {
    // The stand-in id names the category, so the two EONET queries' lists can't collide when merged.
    id: typeof ev.id === 'string' ? ev.id : `eonet-${kind}-${i}`,
    category: kind,
    title: optionalString(ev.title) ?? 'Active Natural Event',
    lon: round(latest.point[0], 3),
    lat: round(latest.point[1], 3),
    dateIso: latest.dateIso,
    sourceUrl: firstSourceUrl(ev.sources) ?? sanitizeHttpsUrl(ev.link) ?? EONET_HOME,
  };
}

function firstSourceUrl(sources: unknown): string | undefined {
  if (!Array.isArray(sources)) return undefined;
  for (const source of sources) {
    const url = sanitizeHttpsUrl(record(source)?.url);
    if (url) return url;
  }
  return undefined;
}

/** The newest geometry with a usable point; undated geometries rank by position, below dated ones. */
function latestGeometry(geoms: unknown[]): { point: [number, number]; dateIso: string | null } | null {
  let latest: { point: [number, number]; dateIso: string | null } | null = null;
  let latestScore = -Infinity;
  for (let index = 0; index < geoms.length; index++) {
    const geometry = record(geoms[index]);
    const point = geometry ? geometryPoint(geometry) : null;
    if (!geometry || !point) continue;
    const dateIso = normalizeUtcIso(geometry.date, 0);
    const dateMs = dateIso ? Date.parse(dateIso) : NaN;
    const score = Number.isFinite(dateMs) ? dateMs : index;
    if (latest === null || score >= latestScore) {
      latest = { point, dateIso };
      latestScore = score;
    }
  }
  return latest;
}

/** A Point's position, or a Polygon outer ring's centroid (circular mean of longitudes). */
function geometryPoint(geometry: Record<string, unknown>): [number, number] | null {
  const coords = geometry.coordinates;
  if (geometry.type === 'Point' && Array.isArray(coords) && coords.length >= 2) {
    const lon = jsonNumber(coords[0]);
    const lat = latitude(coords[1]);
    return lon === null || lat === null ? null : [wrapLongitude(lon), lat];
  }
  if (geometry.type !== 'Polygon' || !Array.isArray(coords) || !Array.isArray(coords[0])) return null;
  const ring: [number, number][] = [];
  for (const pt of coords[0] as unknown[]) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lon = jsonNumber(pt[0]);
    const lat = latitude(pt[1]);
    if (lon !== null && lat !== null) ring.push([lon, lat]);
  }
  // RFC 7946 rings repeat the first vertex at the end; drop it so the centroid is unbiased.
  if (ring.length >= 2) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) ring.pop();
  }
  if (ring.length === 0) return null;
  let sumSin = 0;
  let sumCos = 0;
  let sumLat = 0;
  for (const [lon, lat] of ring) {
    sumSin += Math.sin((lon * Math.PI) / 180);
    sumCos += Math.cos((lon * Math.PI) / 180);
    sumLat += lat;
  }
  return [wrapLongitude((Math.atan2(sumSin, sumCos) * 180) / Math.PI), sumLat / ring.length];
}

/**
 * One list from the two EONET queries, or null unless both answered: a list missing one query's
 * categories would read as "no wildfires" or "no storms" rather than as a failed feed.
 */
export function mergeNaturalEventLists(
  storms: LiveNaturalEvent[] | null,
  wildfires: LiveNaturalEvent[] | null,
): LiveNaturalEvent[] | null {
  if (storms === null || wildfires === null) return null;
  const seen = new Set<string>();
  return [...storms, ...wildfires].filter((ev) => {
    if (seen.has(ev.id)) return false;
    seen.add(ev.id);
    return true;
  });
}

/**
 * Reads `/api/planetary-events` JSON in the browser by the rules the route parsed with, so the
 * route and the direct fallback agree. Null when neither feed is there.
 */
export function readPlanetaryEventsResponse(raw: unknown): PlanetaryEventFeeds | null {
  const body = record(raw);
  const earthquakes = Array.isArray(body?.earthquakes) ? body.earthquakes.flatMap(readQuake) : null;
  const naturalEvents = Array.isArray(body?.naturalEvents) ? body.naturalEvents.flatMap(readNaturalEvent) : null;
  return earthquakes === null && naturalEvents === null ? null : { earthquakes, naturalEvents };
}

function readQuake(raw: unknown): LiveEarthquake[] {
  const q = record(raw);
  const mag = jsonNumber(q?.mag);
  const lat = latitude(q?.lat);
  const lon = jsonNumber(q?.lon);
  const timeMs = jsonNumber(q?.timeMs);
  if (!q || typeof q.id !== 'string' || mag === null || lat === null || lon === null || timeMs === null) return [];
  const depthKm = jsonNumber(q.depthKm);
  return [
    {
      id: q.id,
      mag,
      depthKm: depthKm === null ? null : Math.max(0, depthKm),
      lat,
      lon: wrapLongitude(lon),
      place: optionalString(q.place) ?? 'Earthquake',
      timeMs,
      tsunami: q.tsunami === true,
      url: sanitizeHttpsUrl(q.url) ?? USGS_HOME,
    },
  ];
}

function readNaturalEvent(raw: unknown): LiveNaturalEvent[] {
  const ev = record(raw);
  const kind = category(ev?.category);
  const lat = latitude(ev?.lat);
  const lon = jsonNumber(ev?.lon);
  if (!ev || typeof ev.id !== 'string' || kind === null || lat === null || lon === null) return [];
  return [
    {
      id: ev.id,
      category: kind,
      title: optionalString(ev.title) ?? 'Active Natural Event',
      lat,
      lon: wrapLongitude(lon),
      dateIso: normalizeUtcIso(ev.dateIso, 0),
      sourceUrl: sanitizeHttpsUrl(ev.sourceUrl) ?? EONET_HOME,
    },
  ];
}
