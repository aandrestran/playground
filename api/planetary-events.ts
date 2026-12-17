import { metric } from '@vercel/functions';

const USGS_QUAKES_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const NASA_EONET_PRIMARY_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=volcanoes,severeStorms,seaLakeIce&limit=60';
const NASA_EONET_WILDFIRES_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires&limit=60';
const UPSTREAM_TIMEOUT_MS = 10000;

interface CompactEarthquake {
  id: string;
  mag: number;
  depthKm: number;
  lat: number;
  lon: number;
  place: string;
  timeMs: number;
  tsunami: boolean;
  url: string;
}

type NaturalEventCategory = 'volcanoes' | 'severeStorms' | 'wildfires' | 'seaLakeIce';

interface CompactNaturalEvent {
  id: string;
  category: NaturalEventCategory;
  title: string;
  lat: number;
  lon: number;
  dateIso: string;
  sourceUrl: string;
}

function normalizeLon(lon: number): number {
  let out = (((lon + 180) % 360) + 360) % 360 - 180;
  if (out === -180 && lon > 0) out = 180;
  return out;
}

function sanitizeHttpsUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}

function normalizeIsoTimestamp(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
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

function compactUsgsQuakes(raw: unknown): CompactEarthquake[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const features = (raw as Record<string, unknown>).features;
  if (!Array.isArray(features)) return null;

  const list: CompactEarthquake[] = [];
  for (let i = 0; i < features.length; i++) {
    const feat = features[i];
    if (!feat || typeof feat !== 'object') continue;
    const f = feat as Record<string, unknown>;
    const props = f.properties as Record<string, unknown> | undefined;
    const geom = f.geometry as Record<string, unknown> | undefined;
    const coords = geom?.coordinates;
    if (!props || !Array.isArray(coords) || coords.length < 2) continue;

    if (
      typeof coords[0] !== 'number' ||
      typeof coords[1] !== 'number' ||
      typeof props.mag !== 'number' ||
      typeof props.time !== 'number'
    ) {
      continue;
    }

    const lon = coords[0];
    const lat = coords[1];
    const depthKm = typeof coords[2] === 'number' && Number.isFinite(coords[2]) ? coords[2] : 10;
    const mag = props.mag;
    const timeMs = props.time;
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(mag) ||
      !Number.isFinite(timeMs)
    ) {
      continue;
    }

    list.push({
      id: typeof f.id === 'string' ? f.id : `eq-${i}-${timeMs}`,
      mag: Math.round(mag * 10) / 10,
      depthKm: Math.max(0, Math.round(depthKm * 10) / 10),
      lat: Math.round(lat * 1000) / 1000,
      lon: Math.round(normalizeLon(lon) * 1000) / 1000,
      place: typeof props.place === 'string' && props.place.trim() ? props.place.trim() : 'Earthquake',
      timeMs,
      tsunami: Number(props.tsunami) === 1,
      url: sanitizeHttpsUrl(props.url, 'https://earthquake.usgs.gov/'),
    });
  }

  list.sort((a, b) => b.mag - a.mag || b.timeMs - a.timeMs);
  return list.slice(0, 80);
}

function mapEonetCategory(id: string): NaturalEventCategory | null {
  if (id === 'volcanoes') return 'volcanoes';
  if (id === 'severeStorms') return 'severeStorms';
  if (id === 'wildfires') return 'wildfires';
  if (id === 'seaLakeIce') return 'seaLakeIce';
  return null;
}

function extractEonetCoords(geom: Record<string, unknown>): [number, number] | null {
  const type = geom.type;
  const coords = geom.coordinates;
  if (type === 'Point' && Array.isArray(coords) && coords.length >= 2) {
    if (typeof coords[0] !== 'number' || typeof coords[1] !== 'number') return null;
    const lon = coords[0];
    const lat = coords[1];
    if (Number.isFinite(lon) && Number.isFinite(lat) && lat >= -90 && lat <= 90) {
      return [normalizeLon(lon), lat];
    }
  }
  if (type === 'Polygon' && Array.isArray(coords) && Array.isArray(coords[0])) {
    const rawRing = coords[0] as unknown[];
    const validPts: [number, number][] = [];
    for (const pt of rawRing) {
      if (Array.isArray(pt) && pt.length >= 2 && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
        const lon = pt[0];
        const lat = pt[1];
        if (Number.isFinite(lon) && Number.isFinite(lat) && lat >= -90 && lat <= 90) {
          validPts.push([lon, lat]);
        }
      }
    }
    // RFC 7946 linear rings repeat vertex 0 at the end; strip closing duplicate so centroid is unbiased
    if (validPts.length >= 2) {
      const first = validPts[0];
      const last = validPts[validPts.length - 1];
      if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) {
        validPts.pop();
      }
    }
    if (validPts.length > 0) {
      let sumSinLon = 0;
      let sumCosLon = 0;
      let sumLat = 0;
      for (const [lon, lat] of validPts) {
        const rad = (lon * Math.PI) / 180;
        sumSinLon += Math.sin(rad);
        sumCosLon += Math.cos(rad);
        sumLat += lat;
      }
      const meanLon = (Math.atan2(sumSinLon, sumCosLon) * 180) / Math.PI;
      return [normalizeLon(meanLon), sumLat / validPts.length];
    }
  }
  return null;
}

function compactEonetEvents(raw: unknown): CompactNaturalEvent[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const events = (raw as Record<string, unknown>).events;
  if (!Array.isArray(events)) return null;

  const list: CompactNaturalEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const item = events[i];
    if (!item || typeof item !== 'object') continue;
    const ev = item as Record<string, unknown>;
    const cats = ev.categories;
    const geoms = ev.geometry;
    if (!Array.isArray(cats) || cats.length === 0 || !Array.isArray(geoms) || geoms.length === 0) {
      continue;
    }

    let category: NaturalEventCategory | null = null;
    for (const c of cats) {
      if (c && typeof c === 'object') {
        category = mapEonetCategory(String((c as Record<string, unknown>).id ?? ''));
        if (category) break;
      }
    }
    if (!category) continue;

    // Pick the newest valid geometry entry (preferring latest valid timestamp, falling back to last valid)
    let bestGeom: Record<string, unknown> | null = null;
    let bestPair: [number, number] | null = null;
    let bestTimeMs = -Infinity;
    for (let gIdx = 0; gIdx < geoms.length; gIdx++) {
      const g = geoms[gIdx];
      if (!g || typeof g !== 'object') continue;
      const rec = g as Record<string, unknown>;
      const pair = extractEonetCoords(rec);
      if (!pair) continue;
      const parsedMs = typeof rec.date === 'string' ? Date.parse(rec.date) : NaN;
      const scoreMs = Number.isFinite(parsedMs) ? parsedMs : gIdx;
      if (bestGeom === null || scoreMs >= bestTimeMs) {
        bestGeom = rec;
        bestPair = pair;
        bestTimeMs = scoreMs;
      }
    }
    if (!bestGeom || !bestPair) continue;

    let sourceUrl = sanitizeHttpsUrl(ev.link, 'https://eonet.gsfc.nasa.gov/');
    const sources = ev.sources;
    if (Array.isArray(sources)) {
      for (const s of sources) {
        if (s && typeof s === 'object') {
          const candidate = sanitizeHttpsUrl((s as Record<string, unknown>).url, '');
          if (candidate) {
            sourceUrl = candidate;
            break;
          }
        }
      }
    }

    list.push({
      id: typeof ev.id === 'string' ? ev.id : `eonet-${i}`,
      category,
      title: typeof ev.title === 'string' && ev.title.trim() ? ev.title.trim() : 'Active Natural Event',
      lon: Math.round(bestPair[0] * 1000) / 1000,
      lat: Math.round(bestPair[1] * 1000) / 1000,
      dateIso: normalizeIsoTimestamp(bestGeom.date),
      sourceUrl,
    });
  }

  return list;
}

/**
 * One list from the two EONET queries, or null unless both answered: a list missing one query's
 * categories would read as "no wildfires" or "no storms" rather than as a failed feed.
 */
function mergeNaturalEventLists(
  primary: CompactNaturalEvent[] | null,
  wildfires: CompactNaturalEvent[] | null,
): CompactNaturalEvent[] | null {
  if (primary === null || wildfires === null) return null;
  const merged: CompactNaturalEvent[] = [];
  const seen = new Set<string>();
  for (const list of [primary, wildfires]) {
    for (const ev of list) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      merged.push(ev);
    }
  }
  return merged;
}

interface PlanetaryEventsFetchResult {
  earthquakes: CompactEarthquake[] | null;
  naturalEvents: CompactNaturalEvent[] | null;
  fetchedAtIso: string;
}

let inFlightEvents: Promise<PlanetaryEventsFetchResult> | null = null;

function fetchEventsBundle(): Promise<PlanetaryEventsFetchResult> {
  if (!inFlightEvents) {
    inFlightEvents = Promise.all([
      fetchUpstreamJson(USGS_QUAKES_URL),
      fetchUpstreamJson(NASA_EONET_PRIMARY_URL),
      fetchUpstreamJson(NASA_EONET_WILDFIRES_URL),
    ])
      .then(([usgsRaw, eonetPrimaryRaw, eonetWildfiresRaw]) => ({
        earthquakes: compactUsgsQuakes(usgsRaw),
        naturalEvents: mergeNaturalEventLists(
          compactEonetEvents(eonetPrimaryRaw),
          compactEonetEvents(eonetWildfiresRaw),
        ),
        fetchedAtIso: new Date().toISOString(),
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
          'Cache-Control': 'public, s-maxage=86400',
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
          ? 'public, s-maxage=300, stale-while-revalidate=600'
          : 'public, s-maxage=30, stale-while-revalidate=60',
      },
    },
  );
}
