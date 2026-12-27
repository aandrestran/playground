import { describe, expect, it } from 'vitest';
import { GLOBAL_LOCATIONS, getLocationById } from '@/data/locations';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { NO_SELECTION, reduceSelection, type Selection, type SelectionAction, type SelectionModel } from '@/engine/selection';
import { BOOLEAN_LAYERS, DEFAULT_LAYERS, SETTING_LIMITS } from '@/engine/settings';
import {
  formatShareLink,
  parseShareLink,
  planSelection,
  shareSelection,
  type LinkWorld,
  type SharedSelection,
  type SharedState,
} from '@/engine/shareLink';
import { captureViewState, formatViewHash, type CameraViewState } from '@/engine/viewState';
import type { GeoLocation, LayerSettings, LiveEarthquake, LiveNaturalEvent, MeasurementEndpoint } from '@/types/terra';
import { Quaternion, Vector3 } from 'three';

/** A seeded generator, so a failing case can be rerun from its seed. */
function randomSource(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T,>(items: readonly T[]): T => items[int(0, items.length - 1)];
  /** A number from min to max with this many decimals, as a link writes it. */
  const decimal = (min: number, max: number, places: number) => {
    const scale = 10 ** places;
    return int(Math.ceil(min * scale), Math.floor(max * scale)) / scale + 0;
  };
  return { next, int, pick, decimal, chance: (p: number) => next() < p };
}
type Random = ReturnType<typeof randomSource>;

/** Text that a link must escape: its own separators, percent signs, spaces and non-ASCII. */
const AWKWARD_TEXT = ['Paris, France', 'a;b&c=d#e', '100% ✓', 'M5.2 12 km NE of Tōkyō', '', ' ', 'x:y,z'];

const QUAKES: LiveEarthquake[] = [
  { id: 'us7000abcd', mag: 5.2, depthKm: 10, lat: 35.1, lon: 139.2, place: '12 km NE of Tokyo', timeMs: 1_773_000_000_000, tsunami: false, url: 'https://earthquake.usgs.gov/a' },
  { id: 'ak0258i9x', mag: 3.1, depthKm: null, lat: 61.2, lon: -149.9, place: 'Anchorage, Alaska', timeMs: 1_773_000_100_000, tsunami: false, url: 'https://earthquake.usgs.gov/b' },
];
const NATURAL: LiveNaturalEvent[] = [
  { id: 'EONET_6012', category: 'volcanoes', title: 'Etna, Italy', lat: 37.75, lon: 14.99, dateIso: null, sourceUrl: 'https://eonet.gsfc.nasa.gov/a' },
  { id: 'EONET_7001', category: 'wildfires', title: 'Fire 22; a=b & c', lat: -33.9, lon: 151.2, dateIso: '2026-03-19T00:00:00Z', sourceUrl: 'https://eonet.gsfc.nasa.gov/b' },
  { id: 'EONET 8,9:10%', category: 'severeStorms', title: 'Storm', lat: 15, lon: -60, dateIso: null, sourceUrl: 'https://eonet.gsfc.nasa.gov/c' },
];
const WORLD: LinkWorld = {
  place: getLocationById,
  hasSatellite: (noradId) => TRACKED_SATELLITES.some((satellite) => satellite.noradId === noradId),
  earthquakes: { status: 'live', items: QUAKES },
  naturalEvents: { status: 'cached', items: NATURAL },
};
const REMOTE_PLACE: GeoLocation = {
  id: 'remote:lyon',
  name: 'Lyon',
  country: 'France',
  region: 'Europe',
  category: 'city',
  lat: 45.764,
  lon: 4.8357,
  elevationM: 173,
  summary: 'Found through search.',
  source: 'remote',
};

function randomView(r: Random): CameraViewState {
  const view: CameraViewState = { lat: r.decimal(-90, 90, 5), lon: r.decimal(-180, 180, 5) };
  if (r.chance(0.8)) view.altKm = r.decimal(150, 380_000, 3);
  if (r.chance(0.5)) view.target = [r.decimal(-4, 4, 6), r.decimal(-4, 4, 6), r.decimal(-4, 4, 6)];
  return view;
}

function randomLayers(r: Random): LayerSettings {
  const layers: LayerSettings = { ...DEFAULT_LAYERS };
  for (const key of BOOLEAN_LAYERS) if (r.chance(0.3)) layers[key] = !layers[key];
  if (r.chance(0.3)) layers.displacementScale = r.decimal(0, SETTING_LIMITS.maxDisplacementScale, 4);
  return layers;
}

function randomEndpoint(r: Random): MeasurementEndpoint {
  const point = { lat: r.decimal(-90, 90, 5), lon: r.decimal(-180, 180, 5) };
  return r.chance(0.5) ? { ...point, label: r.pick(AWKWARD_TEXT) } : point;
}

function randomSharedSelection(r: Random): SharedSelection {
  switch (r.int(0, 5)) {
    case 0:
      return { kind: 'none' };
    case 1:
      return { kind: 'point', lat: r.decimal(-90, 90, 5), lon: r.decimal(-180, 180, 5), framed: r.chance(0.5) };
    case 2:
      return { kind: 'place', id: r.pick(GLOBAL_LOCATIONS).id, framed: r.chance(0.5) };
    case 3:
      return { kind: 'satellite', noradId: r.pick(TRACKED_SATELLITES).noradId, following: r.chance(0.5) };
    case 4:
      return { kind: 'event', layer: r.pick(['earthquakes', 'naturalEvents', 'wildfires'] as const), id: r.pick([...AWKWARD_TEXT.filter(Boolean), 'us7000abcd']) };
    default: {
      const count = r.int(0, 2);
      const points = Array.from({ length: count }, () => randomEndpoint(r));
      return { kind: 'measurement', points: points as [] | [MeasurementEndpoint] | [MeasurementEndpoint, MeasurementEndpoint] };
    }
  }
}

/** A state the Share button could write: what is selected is on a layer that is shown. */
function randomState(r: Random): SharedState {
  const selection = randomSharedSelection(r);
  const layers = randomLayers(r);
  if (selection.kind === 'satellite') layers.satellites = true;
  if (selection.kind === 'event') layers[selection.layer] = true;
  const time: SharedState['time'] = r.chance(0.3)
    ? { kind: 'live' }
    : {
        kind: 'fixed',
        atMs: r.int(SETTING_LIMITS.earliestTimeMs, SETTING_LIMITS.latestTimeMs),
        scale: r.pick([1, 60, -60, 1000, -10_000, 0.5, 0, SETTING_LIMITS.maxTimeScale, -SETTING_LIMITS.maxTimeScale]),
        playing: r.chance(0.5),
      };
  return { view: randomView(r), layers, time, selection };
}

/** Any action a person or a feed can take, so a test can reach any selection from any other. */
function randomAction(r: Random): SelectionAction {
  switch (r.int(0, 11)) {
    case 0: {
      const place = r.chance(0.4) ? r.pick(GLOBAL_LOCATIONS) : r.chance(0.3) ? REMOTE_PLACE : null;
      return place
        ? { type: 'inspect', lat: place.lat, lon: place.lon, matchedLocation: place }
        : { type: 'inspect', lat: r.decimal(-90, 90, 5), lon: r.decimal(-180, 180, 5) };
    }
    case 1:
      return r.chance(0.4)
        ? { type: 'selectEvent', event: { kind: 'earthquake', event: r.pick(QUAKES) } }
        : { type: 'selectEvent', event: { kind: 'natural', event: r.pick(NATURAL) } };
    case 2:
      return { type: 'selectSatellite', noradId: r.pick(TRACKED_SATELLITES).noradId, follow: r.chance(0.5) };
    case 3:
      return { type: 'toggleFollow', noradId: r.pick(TRACKED_SATELLITES).noradId };
    case 4:
      return { type: 'dropMeasurementPoint', endpoint: randomEndpoint(r) };
    case 5:
      return { type: 'startMeasurement', start: r.chance(0.5) ? randomEndpoint(r) : undefined };
    case 6:
      return { type: 'clearMeasurement' };
    case 7:
      return { type: 'clear' };
    case 8:
      return { type: 'zoomCloser' };
    case 9:
      return { type: 'cameraFlight' };
    case 10:
      return {
        type: 'setLayers',
        layers: { satellites: r.chance(0.7), earthquakes: r.chance(0.7), naturalEvents: r.chance(0.7), wildfires: r.chance(0.5) },
      };
    default:
      return { type: 'eventsRefreshed', earthquakes: QUAKES, naturalEvents: NATURAL };
  }
}

function randomModel(r: Random): SelectionModel<LayerSettings> {
  let model: SelectionModel<LayerSettings> = { selection: NO_SELECTION, layers: randomLayers(r) };
  for (let step = r.int(0, 8); step > 0; step--) model = reduceSelection(model, randomAction(r));
  return model;
}

/** What the engine does with an opened link: its layers, its camera flight, then its selection. */
function openInModel(before: SelectionModel<LayerSettings>, hash: string): SelectionModel<LayerSettings> {
  const link = parseShareLink(hash);
  expect(link?.problems).toEqual([]);
  const { satellites, earthquakes, naturalEvents, wildfires } = link!.state.layers;
  let model = reduceSelection(before, { type: 'setLayers', layers: { satellites, earthquakes, naturalEvents, wildfires } });
  model = { ...model, layers: { ...link!.state.layers } };
  model = reduceSelection(model, { type: 'cameraFlight' });
  const plan = planSelection(link!.state.selection, WORLD);
  if (plan.status !== 'ready') throw new Error('the feeds are loaded, so the plan cannot wait');
  expect(plan.problem).toBeNull();
  return plan.actions.reduce((current, action) => reduceSelection(current, action), model);
}

/** A place found through search is shared as its point: see shareLink.ts. */
function asShared(selection: Selection): Selection {
  return selection.kind === 'surface' && selection.matchedLocation?.source !== 'curated'
    ? { ...selection, matchedLocation: undefined }
    : selection;
}

const CASES = 3000;

describe('share links', () => {
  it('read back every state the Share button can write, with no problems', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const state = randomState(randomSource(seed));
      const hash = formatShareLink(state);
      expect(parseShareLink(hash), `seed ${seed}: ${hash}`).toEqual({ state, problems: [] });
    }
  });

  it('show the same selection and layers from whatever the page showed before', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const r = randomSource(seed);
      const shared = randomModel(r);
      const before = randomModel(r);
      const hash = formatShareLink({ view: randomView(r), layers: shared.layers, time: { kind: 'live' }, selection: shareSelection(shared.selection) });
      const opened = openInModel(before, hash);
      expect(opened.selection, `seed ${seed}: ${hash}`).toEqual(asShared(shared.selection));
      expect(opened.layers, `seed ${seed}: ${hash}`).toEqual(shared.layers);
    }
  });

  it('open links written before they carried more than the camera', () => {
    const view = captureViewState(new Vector3(0.3, 1.4, 2.2), new Vector3(0.01, 0.02, 0.03), new Quaternion());
    for (const hash of ['#lat=0&lon=-140&alt=6000', '#lat=-33.86&lon=151.2', formatViewHash(view)]) {
      const link = parseShareLink(hash);
      expect(link?.problems, hash).toEqual([]);
      expect(link?.state, hash).toMatchObject({ layers: DEFAULT_LAYERS, time: { kind: 'live' }, selection: { kind: 'none' } });
    }
  });

  it('are not links without a camera', () => {
    for (const hash of ['', '#', '#sel=sat:25544', '#lat=91&lon=0', '#lat=0', '#lon=0&lat=x']) {
      expect(parseShareLink(hash), hash).toBeNull();
    }
  });

  it.each([
    ['sel=teleport:1', 'sel: "teleport:1" is not point:, place:, sat:, follow:, quake:, event:, fire: or measure:'],
    ['sel=sat:abc', 'sel: "sat:abc" is not sat:NORAD'],
    ['sel=point:91,0', 'sel: "point:91,0" is not point:LAT,LON'],
    ['sel=point:1,2,3', 'sel: "point:1,2,3" is not point:LAT,LON'],
    ['sel=measure:1,2;3,4;5,6', 'sel: "measure:1,2;3,4;5,6" is not measure: with up to two points'],
    ['sel=place:%E0%A4%A', 'sel: "place:%E0%A4%A" is not place:ID'],
    ['sel=quake:', 'sel: "quake:" is not quake:ID'],
    ['show=sparkles', 'show: there is no layer "sparkles"'],
    ['show=clouds&hide=clouds', 'hide: clouds is also in show'],
    ['relief=1', 'relief: "1" is not a number from 0 to 0.06'],
    ['relief=0x10', 'relief: "0x10" is not a number'],
    ['t=yesterday', 't: "yesterday" is not a UTC time'],
    ['t=2026-03-20T12:00:00+02:00', 't: "2026-03-20T12:00:00+02:00" is not a UTC time'],
    ['t=1800-01-01T00:00:00Z', 't: "1800-01-01T00:00:00Z" is not a UTC time from 1901 to 4000'],
    ['t=2026-03-20T12:00:00Z&speed=1e9', 'speed: "1e9" is not a number from -100000 to 100000'],
    ['t=2026-03-20T12:00:00Z&paused=yes', 'paused: "yes" is not 0 or 1'],
    ['paused=1', 'speed and paused need a time (t)'],
    ['sel=sat:25544&framed=1', 'framed: only a selected point or place can be framed'],
    ['sel=point:1,2&framed=2', 'framed: "2" is not 0 or 1'],
    ['bogus=1', '"bogus" is not a part of a share link'],
    ['sel=sat:25544&sel=sat:20580', 'sel: given more than once, so the first is used'],
    ['alt=high', 'alt: "high" is not a number'],
    ['target=9,9,9', 'target: "9,9,9" is not a point near Earth'],
    ['hide=satellites&sel=follow:25544', 'layers: satellites is shown, because the link selects a satellite'],
    ['sel=fire:EONET_7001', 'layers: wildfires is shown, because the link selects a wildfire'],
  ])('name the part they cannot read, and still open the camera: %s', (part, problem) => {
    const link = parseShareLink(`#lat=10&lon=20&${part}`);
    expect(link?.state.view).toMatchObject({ lat: 10, lon: 20 });
    expect(link?.problems.join('\n')).toContain(problem);
  });

  it('report a time on a day its month does not have, instead of opening a later day', () => {
    for (const at of ['2026-02-30T12:00:00Z', '2026-04-31T00:00Z', '2027-02-29T23:59:59.5Z']) {
      const link = parseShareLink(`#lat=10&lon=20&t=${at}&speed=60`);
      expect(link?.state.time).toEqual({ kind: 'live' });
      expect(link?.problems.join('\n')).toContain(`t: "${at}" is not a UTC time`);
    }
    // A leap day is a day its month has.
    expect(parseShareLink('#lat=10&lon=20&t=2028-02-29T12:00:00Z')?.state.time).toEqual({
      kind: 'fixed',
      atMs: Date.UTC(2028, 1, 29, 12),
      scale: 1,
      playing: true,
    });
  });

  it('leave a part they cannot read at its default, and keep the parts they can', () => {
    const link = parseShareLink('#lat=10&lon=20&sel=sat:abc&hide=clouds,sparkles&t=never&speed=60');
    expect(link?.state).toEqual({
      view: { lat: 10, lon: 20 },
      layers: { ...DEFAULT_LAYERS, clouds: false },
      time: { kind: 'live' },
      selection: { kind: 'none' },
    });
    expect(link?.problems).toHaveLength(3);
    const first = parseShareLink('#lat=10&lon=20&sel=sat:25544&sel=sat:20580');
    expect(first?.state.selection).toEqual({ kind: 'satellite', noradId: 25544, following: false });
  });

  it('show the layer of what they select, as selecting it in the app does', () => {
    const satellite = parseShareLink('#lat=10&lon=20&hide=satellites,earthquakes&sel=follow:25544');
    expect(satellite?.state.layers).toMatchObject({ satellites: true, earthquakes: false });
    const fire = parseShareLink('#lat=10&lon=20&hide=naturalEvents&sel=fire:EONET_7001');
    expect(fire?.state.layers).toMatchObject({ wildfires: true, naturalEvents: false });
  });

  it('never throw, and keep the camera, whatever follows it', () => {
    const alphabet = '=&:;,%#.-+0123456789abcdeflmnoprstxyzEZT ✓';
    const parts = ['sel=', 'show=', 'hide=', 'relief=', 't=', 'speed=', 'paused=', 'framed=', 'alt=', 'target=', 'point:', 'measure:', 'quake:', ''];
    for (let seed = 1; seed <= CASES; seed++) {
      const r = randomSource(seed);
      let tail = '';
      for (let i = r.int(1, 30); i > 0; i--) tail += r.chance(0.2) ? r.pick(parts) : r.pick([...alphabet]);
      const link = parseShareLink(`#lat=-12.5&lon=99&${tail}`);
      expect(link?.state.view.lat, `seed ${seed}: ${tail}`).toBe(-12.5);
      expect(link?.state.view.lon, `seed ${seed}: ${tail}`).toBe(99);
      for (const problem of link?.problems ?? []) expect(problem.trim(), `seed ${seed}: ${tail}`).not.toBe('');
    }
  });
});

describe('opening a link selection', () => {
  const ready = (selection: SharedSelection, world: Partial<LinkWorld> = {}) => {
    const plan = planSelection(selection, { ...WORLD, ...world });
    if (plan.status !== 'ready') throw new Error('expected the plan to be ready');
    return plan;
  };

  it('waits for an event feed that is still loading, and only for that', () => {
    const syncing = { earthquakes: { status: 'syncing' }, naturalEvents: { status: 'syncing' } } as const;
    expect(planSelection({ kind: 'event', layer: 'earthquakes', id: 'us7000abcd' }, { ...WORLD, ...syncing })).toEqual({ status: 'wait' });
    expect(planSelection({ kind: 'event', layer: 'wildfires', id: 'EONET_7001' }, { ...WORLD, ...syncing })).toEqual({ status: 'wait' });
    expect(planSelection({ kind: 'satellite', noradId: 25544, following: true }, { ...WORLD, ...syncing }).status).toBe('ready');
  });

  it.each([
    [{ kind: 'event', layer: 'earthquakes', id: 'us7000abcd' }, { earthquakes: { status: 'unavailable' } }, 'earthquake us7000abcd cannot be shown: its feed is unavailable'],
    [{ kind: 'event', layer: 'earthquakes', id: 'gone' }, {}, 'earthquake gone is no longer in the feed'],
    [{ kind: 'event', layer: 'earthquakes', id: 'EONET_6012' }, {}, 'earthquake EONET_6012 is no longer in the feed'],
    [{ kind: 'event', layer: 'naturalEvents', id: 'EONET_7001' }, {}, 'EONET_7001 is not a natural event'],
    [{ kind: 'place', id: 'atlantis', framed: true }, {}, 'there is no place "atlantis"'],
    [{ kind: 'satellite', noradId: 1, following: true }, {}, 'satellite 1 is not one TERRA tracks'],
  ] as [SharedSelection, Partial<LinkWorld>, string][])('clears the selection and names what it cannot show: %j', (selection, world, problem) => {
    const plan = ready(selection, world);
    expect(plan.actions).toEqual([{ type: 'clear' }]);
    expect(plan.problem).toContain(problem);
  });

  it('selects with selection actions alone, so the camera keeps the link view', () => {
    const plans = [
      ready({ kind: 'satellite', noradId: 25544, following: false }),
      ready({ kind: 'place', id: 'paris', framed: false }),
      ready({ kind: 'point', lat: 1, lon: 2, framed: true }),
      ready({ kind: 'event', layer: 'earthquakes', id: 'us7000abcd' }),
    ];
    expect(plans.flatMap((plan) => plan.actions.map((action) => action.type))).toEqual([
      'clear', 'selectSatellite', 'clear', 'inspect', 'cameraFlight', 'clear', 'inspect', 'zoomCloser', 'clear', 'selectEvent',
    ]);
  });
});
