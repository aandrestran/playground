import { metric } from '@vercel/functions';

const USGS_QUAKES_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const NASA_EONET_URL = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=60';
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

async function fetchUpstreamJson(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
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
      url: typeof props.url === 'string' ? props.url : 'https://earthquake.usgs.gov/',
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
    const ring = coords[0] as unknown[];
    let sumSinLon = 0;
    let sumCosLon = 0;
    let sumLat = 0;
    let count = 0;
    for (const pt of ring) {
      if (Array.isArray(pt) && pt.length >= 2 && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
        const lon = pt[0];
        const lat = pt[1];
        if (Number.isFinite(lon) && Number.isFinite(lat) && lat >= -90 && lat <= 90) {
          const rad = (lon * Math.PI) / 180;
          sumSinLon += Math.sin(rad);
          sumCosLon += Math.cos(rad);
          sumLat += lat;
          count++;
        }
      }
    }
    if (count > 0) {
      const meanLon = (Math.atan2(sumSinLon, sumCosLon) * 180) / Math.PI;
      return [normalizeLon(meanLon), sumLat / count];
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

    const rawCatId =
      cats[0] && typeof cats[0] === 'object' ? String((cats[0] as Record<string, unknown>).id ?? '') : '';
    const category = mapEonetCategory(rawCatId);
    if (!category) continue;

    const latestGeom = geoms[geoms.length - 1];
    if (!latestGeom || typeof latestGeom !== 'object') continue;
    const pair = extractEonetCoords(latestGeom as Record<string, unknown>);
    if (!pair) continue;

    const sources = ev.sources;
    let sourceUrl = typeof ev.link === 'string' ? ev.link : 'https://eonet.gsfc.nasa.gov/';
    if (Array.isArray(sources) && sources.length > 0 && sources[0] && typeof sources[0] === 'object') {
      const url = (sources[0] as Record<string, unknown>).url;
      if (typeof url === 'string' && url.startsWith('https://')) {
        sourceUrl = url;
      }
    }

    const dateIso =
      typeof (latestGeom as Record<string, unknown>).date === 'string'
        ? String((latestGeom as Record<string, unknown>).date)
        : new Date().toISOString();

    list.push({
      id: typeof ev.id === 'string' ? ev.id : `eonet-${i}`,
      category,
      title: typeof ev.title === 'string' && ev.title.trim() ? ev.title.trim() : 'Active Natural Event',
      lon: Math.round(pair[0] * 1000) / 1000,
      lat: Math.round(pair[1] * 1000) / 1000,
      dateIso,
      sourceUrl,
    });
  }

  return list;
}

export async function GET(): Promise<Response> {
  const startedAt = performance.now();

  const [usgsRaw, eonetRaw] = await Promise.all([
    fetchUpstreamJson(USGS_QUAKES_URL),
    fetchUpstreamJson(NASA_EONET_URL),
  ]);

  const earthquakes = compactUsgsQuakes(usgsRaw);
  const naturalEvents = compactEonetEvents(eonetRaw);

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
      fetchedAtIso: new Date().toISOString(),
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
