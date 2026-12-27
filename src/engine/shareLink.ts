/**
 * Share links: what the Share button writes into the URL hash, and what opening one shows.
 *
 * A link holds what someone needs to see the same globe: the camera, the selection, the layers
 * and the time. A part the link leaves out takes its default (nothing selected, the default
 * layers, live time), so a link means the same thing whatever the page showed before. Each part
 * is read on its own: a part that cannot be read is named in `problems` and left at its default,
 * and the rest of the link still opens. Links from before the selection, layers and time were
 * added (lat, lon, alt and target only) open as they always did.
 *
 *   #lat=48.85660&lon=2.35220&alt=1200&target=0,0,0   the camera, as viewState.ts writes it
 *   &sel=place:paris        what is selected, one of:
 *                             point:LAT,LON  place:ID  sat:NORAD  follow:NORAD
 *                             quake:ID  event:ID  fire:ID
 *                             measure:  measure:POINT  measure:POINT;POINT  (POINT is LAT,LON[,LABEL])
 *   &framed=0               whether a point or place is framed clear of the place card, written
 *                           only when it differs from how selecting it frames it
 *   &show=graticule&hide=clouds,moon&relief=0.03   layers that differ from the defaults
 *   &t=2026-03-20T12:00:00Z&speed=60&paused=1      a time other than live
 *
 * A place from the bundled list is shared by its id. A place found through search is shared as
 * its point, so the reopened card shows the point and the nearest place's name.
 */
import { formatViewHash, parseViewHash, type CameraViewState } from '@/engine/viewState';
import { findEvent } from '@/engine/eventFeeds';
import { eventLayer, type EventLayer, type MeasurementPoints, type Selection, type SelectionAction } from '@/engine/selection';
import { BOOLEAN_LAYERS, DEFAULT_LAYERS, SETTING_LIMITS, type BooleanLayer } from '@/engine/settings';
import type {
  EventFeed,
  GeoLocation,
  LayerSettings,
  LiveEarthquake,
  LiveNaturalEvent,
  MeasurementEndpoint,
} from '@/types/terra';

export interface SharedState {
  readonly view: CameraViewState;
  readonly layers: Readonly<LayerSettings>;
  readonly time: SharedTime;
  readonly selection: SharedSelection;
}

export type SharedTime =
  | { readonly kind: 'live' }
  | { readonly kind: 'fixed'; readonly atMs: number; readonly scale: number; readonly playing: boolean };

export type SharedSelection =
  | { readonly kind: 'none' }
  | { readonly kind: 'point'; readonly lat: number; readonly lon: number; readonly framed: boolean }
  | { readonly kind: 'place'; readonly id: string; readonly framed: boolean }
  | { readonly kind: 'satellite'; readonly noradId: number; readonly following: boolean }
  /** The layer says which feed holds the event: earthquakes, or the natural events and wildfires. */
  | { readonly kind: 'event'; readonly layer: EventLayer; readonly id: string }
  | { readonly kind: 'measurement'; readonly points: MeasurementPoints };

export interface ParsedLink {
  readonly state: SharedState;
  /** One line for each part of the link that could not be read, which was left at its default. */
  readonly problems: readonly string[];
}

const CAMERA_KEYS = ['lat', 'lon', 'alt', 'target'] as const;
const KEYS = new Set<string>([...CAMERA_KEYS, 'sel', 'framed', 'show', 'hide', 'relief', 't', 'speed', 'paused']);
const EVENT_TOKENS: Readonly<Record<EventLayer, string>> = { earthquakes: 'quake', naturalEvents: 'event', wildfires: 'fire' };
const EVENT_LAYER_BY_TOKEN = new Map(
  (Object.entries(EVENT_TOKENS) as [EventLayer, string][]).map(([layer, token]) => [token, layer]),
);
const EVENT_NAMES: Readonly<Record<EventLayer, string>> = {
  earthquakes: 'earthquake',
  naturalEvents: 'natural event',
  wildfires: 'wildfire',
};
const TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const NUMBER_PATTERN = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

/** What the engine shows, as a link records it. */
export function shareSelection(selection: Selection): SharedSelection {
  switch (selection.kind) {
    case 'none':
      return { kind: 'none' };
    case 'surface': {
      const place = selection.matchedLocation;
      if (place?.source === 'curated') return { kind: 'place', id: place.id, framed: selection.keepClearOfCard };
      return { kind: 'point', lat: selection.lat, lon: selection.lon, framed: selection.keepClearOfCard };
    }
    case 'earthquake':
    case 'natural':
      return { kind: 'event', layer: eventLayer(selection), id: selection.event.id };
    case 'satellite':
      return { kind: 'satellite', noradId: selection.noradId, following: selection.following };
    case 'measurement':
      return { kind: 'measurement', points: selection.points };
  }
}

export function formatShareLink(state: SharedState): string {
  const parts = [formatViewHash(state.view).slice(1)];
  const { selection, layers, time } = state;
  if (selection.kind !== 'none') parts.push(`sel=${formatSelection(selection)}`);
  if ((selection.kind === 'point' || selection.kind === 'place') && selection.framed !== framedBySelecting(selection)) {
    parts.push(`framed=${selection.framed ? 1 : 0}`);
  }
  const shown = BOOLEAN_LAYERS.filter((key) => layers[key] && !DEFAULT_LAYERS[key]);
  const hidden = BOOLEAN_LAYERS.filter((key) => !layers[key] && DEFAULT_LAYERS[key]);
  if (shown.length > 0) parts.push(`show=${shown.join(',')}`);
  if (hidden.length > 0) parts.push(`hide=${hidden.join(',')}`);
  if (layers.displacementScale !== DEFAULT_LAYERS.displacementScale) parts.push(`relief=${layers.displacementScale}`);
  if (time.kind === 'fixed') {
    parts.push(`t=${new Date(time.atMs).toISOString().replace('.000Z', 'Z')}`);
    if (time.scale !== 1) parts.push(`speed=${time.scale}`);
    if (!time.playing) parts.push('paused=1');
  }
  return `#${parts.join('&')}`;
}

/** Null when the hash has no camera, which every link has: it is not a share link. */
export function parseShareLink(hash: string): ParsedLink | null {
  const view = parseViewHash(hash);
  if (!view) return null;
  const problems: string[] = [];
  const fields = readFields(hash, problems);
  if (fields.has('alt') && view.altKm === undefined) problems.push(`alt: "${fields.get('alt')}" is not a number`);
  if (fields.has('target') && !view.target) problems.push(`target: "${fields.get('target')}" is not a point near Earth`);

  const layers: LayerSettings = { ...DEFAULT_LAYERS, ...readLayers(fields, problems) };
  const time = readTime(fields, problems);
  let selection = readSelection(fields, problems);
  const framed = fields.get('framed');
  if (framed !== undefined) {
    if (selection.kind !== 'point' && selection.kind !== 'place') {
      problems.push('framed: only a selected point or place can be framed');
    } else if (framed === '0' || framed === '1') {
      selection = { ...selection, framed: framed === '1' };
    } else {
      problems.push(`framed: "${framed}" is not 0 or 1`);
    }
  }
  // What is selected stays visible (engine/selectionRules.ts), so a link cannot hide it.
  const needs =
    selection.kind === 'satellite'
      ? { layer: 'satellites' as const, what: 'satellite' }
      : selection.kind === 'event'
        ? { layer: selection.layer, what: EVENT_NAMES[selection.layer] }
        : null;
  if (needs && !layers[needs.layer]) {
    layers[needs.layer] = true;
    problems.push(`layers: ${needs.layer} is shown, because the link selects a ${needs.what}`);
  }
  return { state: { view, layers, time, selection }, problems };
}

export interface LinkWorld {
  place(id: string): GeoLocation | undefined;
  hasSatellite(noradId: number): boolean;
  readonly earthquakes: EventFeed<LiveEarthquake>;
  readonly naturalEvents: EventFeed<LiveNaturalEvent>;
}

export type SelectionPlan =
  /** The selection is an event whose feed is still loading. */
  | { readonly status: 'wait' }
  | { readonly status: 'ready'; readonly actions: readonly SelectionAction[]; readonly problem: string | null };

/**
 * The selection actions that show a link's selection, after the link's camera flight. They start
 * with a clear, so the result does not depend on what was selected before.
 */
export function planSelection(shared: SharedSelection, world: LinkWorld): SelectionPlan {
  const clear: SelectionAction = { type: 'clear' };
  const ready = (actions: readonly SelectionAction[], problem: string | null = null): SelectionPlan => ({
    status: 'ready',
    actions: [clear, ...actions],
    problem,
  });
  switch (shared.kind) {
    case 'none':
      return ready([]);
    case 'point':
      // Selecting a point leaves it unframed; zoomCloser frames it without moving the camera here.
      return ready([{ type: 'inspect', lat: shared.lat, lon: shared.lon }, ...(shared.framed ? [{ type: 'zoomCloser' } as const] : [])]);
    case 'place': {
      const place = world.place(shared.id);
      if (!place) return ready([], `sel: there is no place "${shared.id}"`);
      // Selecting a place frames it; a camera flight is what unframes one.
      return ready([
        { type: 'inspect', lat: place.lat, lon: place.lon, matchedLocation: place },
        ...(shared.framed ? [] : [{ type: 'cameraFlight' } as const]),
      ]);
    }
    case 'satellite':
      if (!world.hasSatellite(shared.noradId)) return ready([], `sel: satellite ${shared.noradId} is not one TERRA tracks`);
      return ready([{ type: 'selectSatellite', noradId: shared.noradId, follow: shared.following }]);
    case 'event': {
      const name = `${EVENT_NAMES[shared.layer]} ${shared.id}`;
      const feed = shared.layer === 'earthquakes' ? world.earthquakes : world.naturalEvents;
      if (feed.status === 'syncing') return { status: 'wait' };
      if (feed.status === 'unavailable') return ready([], `sel: ${name} cannot be shown: its feed is unavailable`);
      const event = findEvent(shared.id, world);
      if (!event || (event.kind === 'earthquake') !== (shared.layer === 'earthquakes')) {
        return ready([], `sel: ${name} is no longer in the feed`);
      }
      if (eventLayer(event) !== shared.layer) return ready([], `sel: ${shared.id} is not a ${EVENT_NAMES[shared.layer]}`);
      return ready([{ type: 'selectEvent', event }]);
    }
    case 'measurement': {
      const [start, end] = shared.points;
      return ready([
        { type: 'startMeasurement', start },
        ...(end ? [{ type: 'dropMeasurementPoint', endpoint: end } as const] : []),
      ]);
    }
  }
}

function framedBySelecting(selection: { readonly kind: 'point' | 'place' }): boolean {
  return selection.kind === 'place';
}

function formatSelection(selection: Exclude<SharedSelection, { kind: 'none' }>): string {
  switch (selection.kind) {
    case 'point':
      return `point:${coordinate(selection.lat)},${coordinate(selection.lon)}`;
    case 'place':
      return `place:${encodeURIComponent(selection.id)}`;
    case 'satellite':
      return `${selection.following ? 'follow' : 'sat'}:${selection.noradId}`;
    case 'event':
      return `${EVENT_TOKENS[selection.layer]}:${encodeURIComponent(selection.id)}`;
    case 'measurement':
      return `measure:${selection.points.map(formatEndpoint).join(';')}`;
  }
}

function formatEndpoint(point: MeasurementEndpoint): string {
  const at = `${coordinate(point.lat)},${coordinate(point.lon)}`;
  return point.label === undefined ? at : `${at},${encodeURIComponent(point.label)}`;
}

function coordinate(value: number): string {
  return value.toFixed(5);
}

/** The link's parts by name, first of each, still percent-encoded. */
function readFields(hash: string, problems: string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const part of hash.replace(/^#/, '').split('&')) {
    if (!part) continue;
    const at = part.indexOf('=');
    const key = at < 0 ? part : part.slice(0, at);
    const value = at < 0 ? '' : part.slice(at + 1);
    if (!KEYS.has(key)) {
      problems.push(`"${key}" is not a part of a share link`);
    } else if (fields.has(key)) {
      problems.push(`${key}: given more than once, so the first is used`);
    } else {
      fields.set(key, value);
    }
  }
  return fields;
}

function readLayers(fields: Map<string, string>, problems: string[]): Partial<LayerSettings> {
  const changes: Partial<LayerSettings> = {};
  const listed = (key: 'show' | 'hide') => {
    const names = (fields.get(key) ?? '').split(',').filter(Boolean);
    const known = names.filter((name): name is BooleanLayer => (BOOLEAN_LAYERS as readonly string[]).includes(name));
    for (const name of names) if (!known.includes(name as BooleanLayer)) problems.push(`${key}: there is no layer "${name}"`);
    return known;
  };
  const shown = listed('show');
  const hidden = listed('hide');
  for (const name of shown) changes[name] = true;
  for (const name of hidden) {
    if (shown.includes(name)) {
      problems.push(`hide: ${name} is also in show, so it keeps its default`);
      delete changes[name];
    } else {
      changes[name] = false;
    }
  }
  const relief = fields.get('relief');
  if (relief !== undefined) {
    const value = readNumber(relief);
    if (value === null || value < 0 || value > SETTING_LIMITS.maxDisplacementScale) {
      problems.push(`relief: "${relief}" is not a number from 0 to ${SETTING_LIMITS.maxDisplacementScale}`);
    } else {
      changes.displacementScale = value;
    }
  }
  return changes;
}

function readTime(fields: Map<string, string>, problems: string[]): SharedTime {
  const at = fields.get('t');
  const speed = fields.get('speed');
  const paused = fields.get('paused');
  if (at === undefined) {
    if (speed !== undefined || paused !== undefined) problems.push('speed and paused need a time (t), so the time is live');
    return { kind: 'live' };
  }
  // Date.parse reads a day the month does not have (30 February) as a day of the next month.
  const dayMs = TIME_PATTERN.test(at) ? Date.parse(at.slice(0, 10)) : NaN;
  const dayExists = Number.isFinite(dayMs) && new Date(dayMs).toISOString().slice(0, 10) === at.slice(0, 10);
  const atMs = dayExists ? Date.parse(at) : NaN;
  if (!Number.isFinite(atMs) || atMs < SETTING_LIMITS.earliestTimeMs || atMs > SETTING_LIMITS.latestTimeMs) {
    problems.push(`t: "${at}" is not a UTC time from 1901 to 4000, such as 2026-03-20T12:00:00Z`);
    return { kind: 'live' };
  }
  let scale = 1;
  if (speed !== undefined) {
    const value = readNumber(speed);
    if (value === null || Math.abs(value) > SETTING_LIMITS.maxTimeScale) {
      problems.push(`speed: "${speed}" is not a number from -${SETTING_LIMITS.maxTimeScale} to ${SETTING_LIMITS.maxTimeScale}`);
    } else {
      scale = value;
    }
  }
  let playing = true;
  if (paused === '1') playing = false;
  else if (paused !== undefined && paused !== '0') problems.push(`paused: "${paused}" is not 0 or 1`);
  return { kind: 'fixed', atMs, scale, playing };
}

function readSelection(fields: Map<string, string>, problems: string[]): SharedSelection {
  const raw = fields.get('sel');
  if (raw === undefined) return { kind: 'none' };
  const colon = raw.indexOf(':');
  const token = colon < 0 ? raw : raw.slice(0, colon);
  const rest = colon < 0 ? '' : raw.slice(colon + 1);
  const fail = (why: string): SharedSelection => {
    problems.push(`sel: "${raw}" ${why}`);
    return { kind: 'none' };
  };
  switch (token) {
    case 'point': {
      const point = readPoint(rest.split(','));
      return point && rest.split(',').length === 2
        ? { kind: 'point', lat: point.lat, lon: point.lon, framed: false }
        : fail('is not point:LAT,LON');
    }
    case 'place': {
      const id = decode(rest);
      return id ? { kind: 'place', id, framed: true } : fail('is not place:ID');
    }
    case 'sat':
    case 'follow': {
      const noradId = /^\d{1,9}$/.test(rest) ? Number(rest) : 0;
      return noradId > 0
        ? { kind: 'satellite', noradId, following: token === 'follow' }
        : fail(`is not ${token}:NORAD, a satellite's catalog number`);
    }
    case 'measure': {
      if (rest === '') return { kind: 'measurement', points: [] };
      const points = rest.split(';').map((point) => readEndpoint(point));
      if (points.length > 2 || points.some((point) => point === null)) {
        return fail('is not measure: with up to two points, each LAT,LON or LAT,LON,LABEL');
      }
      const [start, end] = points as MeasurementEndpoint[];
      return { kind: 'measurement', points: end ? [start, end] : [start] };
    }
    default: {
      const layer = EVENT_LAYER_BY_TOKEN.get(token);
      if (!layer) return fail('is not point:, place:, sat:, follow:, quake:, event:, fire: or measure:');
      const id = decode(rest);
      return id ? { kind: 'event', layer, id } : fail(`is not ${token}:ID`);
    }
  }
}

function readEndpoint(text: string): MeasurementEndpoint | null {
  const parts = text.split(',');
  if (parts.length < 2 || parts.length > 3) return null;
  const point = readPoint(parts.slice(0, 2));
  if (!point) return null;
  if (parts.length === 2) return point;
  const label = decode(parts[2]);
  return label === null ? null : { ...point, label };
}

function readPoint([lat, lon]: string[]): { lat: number; lon: number } | null {
  const y = readNumber(lat ?? '');
  const x = readNumber(lon ?? '');
  return y !== null && x !== null && Math.abs(y) <= 90 && Math.abs(x) <= 180 ? { lat: y, lon: x } : null;
}

function readNumber(text: string): number | null {
  if (!NUMBER_PATTERN.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value + 0 : null;
}

function decode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}
