import { normalizeLongitude } from '@/engine/math/geo';
import type { LiveEarthquake, LiveNaturalEvent, NaturalEventCategory } from '@/types/terra';

const SAME_ORIGIN_EVENTS_URL = '/api/planetary-events';
const USGS_DIRECT_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const EONET_DIRECT_PRIMARY_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=volcanoes,severeStorms,seaLakeIce&limit=60';
const EONET_DIRECT_WILDFIRES_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires&limit=60';
const REQUEST_TIMEOUT_MS = 12000;

export type MagnitudeTier = 'minor' | 'moderate' | 'strong';

export interface LivePlanetaryEventsBundle {
  earthquakes: LiveEarthquake[] | null;
  naturalEvents: LiveNaturalEvent[] | null;
  fetchedAtIso: string;
}

export function classifyMagnitudeTier(mag: number): MagnitudeTier {
  if (mag >= 5.5) return 'strong';
  if (mag >= 4.0) return 'moderate';
  return 'minor';
}

export function sanitizeHttpsUrl(raw: unknown, fallback: string): string {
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

export function parseUsgsGeoJson(payload: unknown): LiveEarthquake[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const features = (payload as Record<string, unknown>).features;
  if (!Array.isArray(features)) return null;

  const list: LiveEarthquake[] = [];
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
      lon: Math.round(normalizeLongitude(lon) * 1000) / 1000,
      place: typeof props.place === 'string' && props.place.trim() ? props.place.trim() : 'Earthquake',
      timeMs,
      tsunami: Number(props.tsunami) === 1,
      url: sanitizeHttpsUrl(props.url, 'https://earthquake.usgs.gov/'),
    });
  }

  list.sort((a, b) => b.mag - a.mag || b.timeMs - a.timeMs);
  return list.slice(0, 80);
}

function mapCategory(id: string): NaturalEventCategory | null {
  if (id === 'volcanoes') return 'volcanoes';
  if (id === 'severeStorms') return 'severeStorms';
  if (id === 'wildfires') return 'wildfires';
  if (id === 'seaLakeIce') return 'seaLakeIce';
  return null;
}

function extractGeometryPoint(geom: Record<string, unknown>): [number, number] | null {
  const type = geom.type;
  const coords = geom.coordinates;
  if (type === 'Point' && Array.isArray(coords) && coords.length >= 2) {
    if (typeof coords[0] !== 'number' || typeof coords[1] !== 'number') return null;
    const lon = coords[0];
    const lat = coords[1];
    if (Number.isFinite(lon) && Number.isFinite(lat) && lat >= -90 && lat <= 90) {
      return [normalizeLongitude(lon), lat];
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
    // RFC 7946 linear rings repeat vertex 0 at the end; strip duplicate closing vertex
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
      return [normalizeLongitude(meanLon), sumLat / validPts.length];
    }
  }
  return null;
}

export function parseEonetEvents(payload: unknown): LiveNaturalEvent[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const events = (payload as Record<string, unknown>).events;
  if (!Array.isArray(events)) return null;

  const list: LiveNaturalEvent[] = [];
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
        category = mapCategory(String((c as Record<string, unknown>).id ?? ''));
        if (category) break;
      }
    }
    if (!category) continue;

    let bestGeom: Record<string, unknown> | null = null;
    let bestPt: [number, number] | null = null;
    let bestTimeMs = -Infinity;
    for (let gIdx = 0; gIdx < geoms.length; gIdx++) {
      const g = geoms[gIdx];
      if (!g || typeof g !== 'object') continue;
      const rec = g as Record<string, unknown>;
      const pt = extractGeometryPoint(rec);
      if (!pt) continue;
      const parsedMs = typeof rec.date === 'string' ? Date.parse(rec.date) : NaN;
      const scoreMs = Number.isFinite(parsedMs) ? parsedMs : gIdx;
      if (bestGeom === null || scoreMs >= bestTimeMs) {
        bestGeom = rec;
        bestPt = pt;
        bestTimeMs = scoreMs;
      }
    }
    if (!bestGeom || !bestPt) continue;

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
      lon: Math.round(bestPt[0] * 1000) / 1000,
      lat: Math.round(bestPt[1] * 1000) / 1000,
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
  primary: LiveNaturalEvent[] | null,
  wildfires: LiveNaturalEvent[] | null,
): LiveNaturalEvent[] | null {
  if (primary === null || wildfires === null) return null;
  const merged: LiveNaturalEvent[] = [];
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

async function fetchJson(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, mode: 'cors' });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return await res.json();
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function sanitizeProxyEarthquakes(raw: unknown): LiveEarthquake[] | null {
  if (!Array.isArray(raw)) return null;
  const out: LiveEarthquake[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    if (
      typeof q.id !== 'string' ||
      typeof q.mag !== 'number' ||
      !Number.isFinite(q.mag) ||
      typeof q.lat !== 'number' ||
      !Number.isFinite(q.lat) ||
      typeof q.lon !== 'number' ||
      !Number.isFinite(q.lon) ||
      typeof q.timeMs !== 'number' ||
      !Number.isFinite(q.timeMs)
    ) {
      continue;
    }
    out.push({
      id: q.id,
      mag: q.mag,
      depthKm: typeof q.depthKm === 'number' && Number.isFinite(q.depthKm) ? Math.max(0, q.depthKm) : 10,
      lat: q.lat,
      lon: normalizeLongitude(q.lon),
      place: typeof q.place === 'string' && q.place.trim() ? q.place.trim() : 'Earthquake',
      timeMs: q.timeMs,
      tsunami: Boolean(q.tsunami),
      url: sanitizeHttpsUrl(q.url, 'https://earthquake.usgs.gov/'),
    });
  }
  return out;
}

function sanitizeProxyNaturalEvents(raw: unknown): LiveNaturalEvent[] | null {
  if (!Array.isArray(raw)) return null;
  const out: LiveNaturalEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const ev = item as Record<string, unknown>;
    const cat = typeof ev.category === 'string' ? mapCategory(ev.category) : null;
    if (
      typeof ev.id !== 'string' ||
      !cat ||
      typeof ev.lat !== 'number' ||
      !Number.isFinite(ev.lat) ||
      typeof ev.lon !== 'number' ||
      !Number.isFinite(ev.lon)
    ) {
      continue;
    }
    out.push({
      id: ev.id,
      category: cat,
      title: typeof ev.title === 'string' && ev.title.trim() ? ev.title.trim() : 'Active Natural Event',
      lat: ev.lat,
      lon: normalizeLongitude(ev.lon),
      dateIso: normalizeIsoTimestamp(ev.dateIso),
      sourceUrl: sanitizeHttpsUrl(ev.sourceUrl, 'https://eonet.gsfc.nasa.gov/'),
    });
  }
  return out;
}

function extractProxyFeeds(
  raw: unknown,
): { earthquakes: LiveEarthquake[] | null; naturalEvents: LiveNaturalEvent[] | null; fetchedAtIso?: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const hasQuakesKey = 'earthquakes' in obj;
  const hasNaturalKey = 'naturalEvents' in obj;
  if (!hasQuakesKey && !hasNaturalKey) return null;

  const earthquakes = sanitizeProxyEarthquakes(obj.earthquakes);
  const naturalEvents = sanitizeProxyNaturalEvents(obj.naturalEvents);
  if (earthquakes === null && naturalEvents === null) return null;

  return {
    earthquakes,
    naturalEvents,
    fetchedAtIso: typeof obj.fetchedAtIso === 'string' ? obj.fetchedAtIso : undefined,
  };
}

/**
 * Fetches live USGS earthquakes and NASA EONET natural events.
 * Prefers the edge-cached same-origin /api/planetary-events endpoint and retries any missing
 * feed individually against direct CORS upstream endpoints without clobbering failed feeds as [].
 */
export async function fetchLivePlanetaryEvents(): Promise<LivePlanetaryEventsBundle | null> {
  const proxyRaw = await fetchJson(SAME_ORIGIN_EVENTS_URL);
  const proxy = extractProxyFeeds(proxyRaw);

  let earthquakes: LiveEarthquake[] | null = proxy?.earthquakes ?? null;
  let naturalEvents: LiveNaturalEvent[] | null = proxy?.naturalEvents ?? null;

  if (earthquakes !== null && naturalEvents !== null) {
    return {
      earthquakes,
      naturalEvents,
      fetchedAtIso: proxy?.fetchedAtIso ?? new Date().toISOString(),
    };
  }

  const [usgsRaw, eonetPrimaryRaw, eonetWildfiresRaw] = await Promise.all([
    earthquakes === null ? fetchJson(USGS_DIRECT_URL) : Promise.resolve(null),
    naturalEvents === null ? fetchJson(EONET_DIRECT_PRIMARY_URL) : Promise.resolve(null),
    naturalEvents === null ? fetchJson(EONET_DIRECT_WILDFIRES_URL) : Promise.resolve(null),
  ]);

  let directRecovered = false;
  if (earthquakes === null) {
    earthquakes = parseUsgsGeoJson(usgsRaw);
    if (earthquakes !== null) directRecovered = true;
  }
  if (naturalEvents === null) {
    naturalEvents = mergeNaturalEventLists(
      parseEonetEvents(eonetPrimaryRaw),
      parseEonetEvents(eonetWildfiresRaw),
    );
    if (naturalEvents !== null) directRecovered = true;
  }

  if (earthquakes === null && naturalEvents === null) return null;
  return {
    earthquakes,
    naturalEvents,
    fetchedAtIso: directRecovered
      ? new Date().toISOString()
      : (proxy?.fetchedAtIso ?? new Date().toISOString()),
  };
}
