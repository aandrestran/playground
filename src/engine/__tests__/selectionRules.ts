/**
 * The rules of selecting things on the globe, written against what a person sees.
 *
 * explore() tries every sequence of ACTIONS from a fresh start, breadth first, and checks the
 * rules after every step. A broken rule comes back with the shortest sequence that breaks it.
 * When you add a way to select something, add its action here, and a rule if it needs one.
 */
import {
  eventLayer,
  type EventLayer,
  type SelectionAction,
  type SelectionLayers,
} from '@/engine/selection';
import type {
  GeoLocation,
  LiveEarthquake,
  LiveNaturalEvent,
  MeasurementEndpoint,
  PlanetaryEventSelection,
} from '@/types/terra';

/** What a person can see: the telemetry the HUD reads, then the scene. */
export interface Observation {
  readonly layers: SelectionLayers;
  readonly satellite: number | null;
  readonly following: number | null;
  readonly surface: {
    readonly lat: number;
    readonly lon: number;
    readonly place: string | null;
    readonly keepClearOfCard: boolean;
  } | null;
  readonly event: PlanetaryEventSelection | null;
  readonly measuring: boolean;
  readonly cameraFollowing: boolean;
  readonly highlight: number | null;
  readonly pin: { readonly lat: number; readonly lon: number } | null;
  readonly measured: readonly MeasurementEndpoint[];
  readonly eventLayersShown: Pick<SelectionLayers, EventLayer>;
}

/** Something that handles selection actions, such as the engine or a model of it. */
export interface System<S> {
  readonly initial: S;
  step(state: S, action: SelectionAction): S;
  observe(state: S): Observation;
}

export interface LabeledAction {
  readonly label: string;
  readonly action: SelectionAction;
}

export const ISS = 25544;
export const HUBBLE = 20580;
export const PARIS: MeasurementEndpoint = { lat: 48.8566, lon: 2.3522 };
export const SYDNEY: MeasurementEndpoint = { lat: -33.8688, lon: 151.2093 };
export const START_LAYERS: SelectionLayers = { satellites: true, earthquakes: true, naturalEvents: true, wildfires: false };

const PARIS_PLACE: GeoLocation = {
  id: 'paris',
  name: 'Paris',
  country: 'France',
  region: 'Île-de-France',
  category: 'city',
  ...PARIS,
  elevationM: 35,
  summary: '',
};
const QUAKE: LiveEarthquake = {
  id: 'quake',
  mag: 6.1,
  depthKm: 10,
  lat: 38.3,
  lon: 142.4,
  place: 'off Honshu',
  timeMs: 0,
  tsunami: false,
  url: '',
};
const VOLCANO: LiveNaturalEvent = {
  id: 'volcano',
  category: 'volcanoes',
  title: 'Etna',
  lat: 37.75,
  lon: 14.99,
  dateIso: '2026-12-01',
  sourceUrl: '',
};
const WILDFIRE: LiveNaturalEvent = { ...VOLCANO, id: 'wildfire', category: 'wildfires', title: 'Fire', lat: 34.1, lon: -118.3 };

/**
 * Ordered roughly as people reach them: the globe first, then the HUD, then switches and feeds.
 * "inspect" is a click on the globe outside a measurement, a landmark, or a search result.
 */
export const ACTIONS: readonly LabeledAction[] = [
  { label: 'inspect Paris', action: { type: 'inspect', ...PARIS } },
  { label: 'inspect Sydney', action: { type: 'inspect', ...SYDNEY } },
  { label: 'search for Paris', action: { type: 'inspect', ...PARIS, matchedLocation: PARIS_PLACE } },
  { label: 'inspect lat 95, lon 190', action: { type: 'inspect', lat: 95, lon: 190 } },
  { label: 'inspect an invalid point', action: { type: 'inspect', lat: Number.NaN, lon: 0 } },
  { label: 'select the earthquake', action: { type: 'selectEvent', event: { kind: 'earthquake', event: QUAKE } } },
  { label: 'select the volcano', action: { type: 'selectEvent', event: { kind: 'natural', event: VOLCANO } } },
  { label: 'select the wildfire', action: { type: 'selectEvent', event: { kind: 'natural', event: WILDFIRE } } },
  { label: 'follow the ISS', action: { type: 'selectSatellite', noradId: ISS, follow: true } },
  { label: 'select the ISS', action: { type: 'selectSatellite', noradId: ISS, follow: false } },
  { label: 'select Hubble', action: { type: 'selectSatellite', noradId: HUBBLE, follow: false } },
  { label: 'toggle follow on the ISS', action: { type: 'toggleFollow', noradId: ISS } },
  { label: 'toggle follow on Hubble', action: { type: 'toggleFollow', noradId: HUBBLE } },
  { label: 'Shift+click Paris', action: { type: 'dropMeasurementPoint', endpoint: PARIS } },
  { label: 'Shift+click Sydney', action: { type: 'dropMeasurementPoint', endpoint: SYDNEY } },
  { label: 'press Measure', action: { type: 'startMeasurement' } },
  { label: 'measure from Paris', action: { type: 'startMeasurement', start: PARIS } },
  { label: 'cancel the measurement', action: { type: 'clearMeasurement' } },
  { label: 'press Esc', action: { type: 'clear' } },
  { label: 'zoom closer', action: { type: 'zoomCloser' } },
  { label: 'fly to a preset or shared view', action: { type: 'cameraFlight' } },
  ...(['satellites', 'earthquakes', 'naturalEvents', 'wildfires'] as const).flatMap((layer) => [
    { label: `hide ${layer}`, action: { type: 'setLayers', layers: layerSwitch(layer, false) } } as const,
    { label: `show ${layer}`, action: { type: 'setLayers', layers: layerSwitch(layer, true) } } as const,
  ]),
  {
    label: 'feeds refresh unchanged',
    action: { type: 'eventsRefreshed', earthquakes: [QUAKE], naturalEvents: [VOLCANO, WILDFIRE] },
  },
  {
    label: 'feeds refresh with the earthquake relocated',
    action: { type: 'eventsRefreshed', earthquakes: [{ ...QUAKE, lat: 38.6, lon: 142.9 }], naturalEvents: [VOLCANO, WILDFIRE] },
  },
  { label: 'feeds refresh after every event ended', action: { type: 'eventsRefreshed', earthquakes: [], naturalEvents: [] } },
];

type StateRule = (seen: Observation) => string | null;
type StepRule = (before: Observation, action: SelectionAction, after: Observation) => string | null;

export const STATE_RULES: Readonly<Record<string, StateRule>> = {
  'one thing is selected at a time': (o) => {
    const active = [
      o.satellite !== null && `satellite ${o.satellite}`,
      o.event && `the ${o.event.event.id}`,
      o.surface && 'a point',
      (o.measuring || o.measured.length > 0) && 'a measurement',
    ].filter(Boolean);
    return active.length > 1 ? `${active.join(' and ')} are selected together` : null;
  },
  'only the selected satellite is followed': (o) =>
    o.following !== null && o.following !== o.satellite
      ? `following ${o.following} while ${o.satellite ?? 'no satellite'} is selected`
      : null,
  'the camera follows exactly when a satellite is followed': (o) => {
    if (o.cameraFollowing === (o.following !== null)) return null;
    return o.cameraFollowing
      ? 'the camera is still following, but no satellite is followed'
      : `${o.following} is followed, but the camera is not following it`;
  },
  'what is selected stays visible': (o) => {
    if (o.satellite !== null && !o.layers.satellites) {
      return `satellite ${o.satellite} is selected, but the satellites layer is hidden`;
    }
    if (o.event && !o.layers[eventLayer(o.event)]) {
      return `the ${o.event.event.id} is selected, but the ${eventLayer(o.event)} layer is hidden`;
    }
    return null;
  },
  'the highlighted satellite is the selected one': (o) =>
    o.highlight === o.satellite ? null : `satellite ${o.highlight} is highlighted, ${o.satellite} is selected`,
  'the pin marks the selected point or event': (o) => {
    const expected = o.surface
      ? { lat: o.surface.lat, lon: o.surface.lon }
      : o.event
        ? { lat: o.event.event.lat, lon: o.event.event.lon }
        : null;
    return same(o.pin, expected) ? null : `the pin is at ${point(o.pin)}, the selection at ${point(expected)}`;
  },
  'an open measurement has fewer than two points': (o) => {
    if (o.measuring && o.measured.length === 2) return 'still measuring with both points placed';
    if (!o.measuring && o.measured.length === 1) return 'one point placed, but no longer measuring';
    return null;
  },
  'event markers follow the layer switches': (o) => {
    const switches = { earthquakes: o.layers.earthquakes, naturalEvents: o.layers.naturalEvents, wildfires: o.layers.wildfires };
    return same(o.eventLayersShown, switches)
      ? null
      : `markers ${JSON.stringify(o.eventLayersShown)}, switches ${JSON.stringify(switches)}`;
  },
};

export const STEP_RULES: Readonly<Record<string, StepRule>> = {
  'Esc clears everything': (_, action, o) =>
    action.type === 'clear' && selected(o) !== 'nothing' ? `${selected(o)} is still selected` : null,
  'selecting shows what was selected': (_, action, o) => {
    if (action.type === 'selectSatellite') {
      const following = action.follow ? action.noradId : null;
      return o.satellite === action.noradId && o.following === following
        ? null
        : `satellite ${o.satellite} is selected and ${o.following} followed`;
    }
    if (action.type === 'selectEvent' && o.event?.event.id !== action.event.event.id) {
      return `the ${action.event.event.id} was chosen, but ${selected(o)} is selected`;
    }
    return null;
  },
  'the follow switch flips following': (before, action, o) => {
    if (action.type !== 'toggleFollow') return null;
    const following = before.following === action.noradId ? null : action.noradId;
    const satellite = (id: number | null) => (id === null ? 'none' : `satellite ${id}`);
    return o.satellite === action.noradId && o.following === following
      ? null
      : `selected ${satellite(o.satellite)} and followed ${satellite(o.following)}, ` +
          `instead of selected ${satellite(action.noradId)} and followed ${satellite(following)}`;
  },
  'a click inspects that point': (before, action, o) => {
    if (action.type !== 'inspect') return null;
    if (!Number.isFinite(action.lat) || !Number.isFinite(action.lon)) {
      return same(before, o) ? null : 'an invalid point changed the selection';
    }
    if (!o.surface) return `${selected(o)} is selected instead of the point`;
    if (Math.abs(o.surface.lat) > 90 || Math.abs(o.surface.lon) > 180) return `${point(o.surface)} is off the globe`;
    // A point beside a framed place keeps the frame, so the new point stays under the finger.
    const keepClear = Boolean(action.matchedLocation) || (before.surface?.keepClearOfCard ?? false);
    return o.surface.keepClearOfCard === keepClear ? null : `keepClearOfCard is ${o.surface.keepClearOfCard}`;
  },
  'Shift+click adds a point to an open measurement, or starts one': (before, action, o) => {
    if (action.type !== 'dropMeasurementPoint') return null;
    const points = before.measuring && before.measured.length === 1 ? [before.measured[0], action.endpoint] : [action.endpoint];
    return same(o.measured, points) && o.measuring === (points.length === 1)
      ? null
      : `measured ${JSON.stringify(o.measured)}, measuring ${o.measuring}`;
  },
  'Measure opens a new measurement': (_, action, o) => {
    if (action.type !== 'startMeasurement') return null;
    return o.measuring && same(o.measured, action.start ? [action.start] : [])
      ? null
      : `measured ${JSON.stringify(o.measured)}, measuring ${o.measuring}`;
  },
  'a camera flight stops following and lets the card frame go': (before, action, o) => {
    if (action.type !== 'cameraFlight') return null;
    if (o.following !== null) return `still following ${o.following}`;
    if (o.surface?.keepClearOfCard) return 'the point is still framed clear of the card';
    return selected(o) === selected(before) ? null : `${selected(before)} became ${selected(o)}`;
  },
  'zoom closer frames the point clear of the card': (before, action, o) => {
    if (action.type !== 'zoomCloser') return null;
    if (!before.surface) return same(before, o) ? null : 'zooming changed the selection';
    return o.surface?.keepClearOfCard && same(point(o.surface), point(before.surface)) ? null : 'the point is not framed';
  },
  'switches and feed updates never select anything': (before, action, o) => {
    if (action.type !== 'setLayers' && action.type !== 'eventsRefreshed' && action.type !== 'clearMeasurement') return null;
    if (selected(o) === selected(before) || selected(o) === 'nothing') return null;
    return `${selected(before)} became ${selected(o)}`;
  },
  'hiding a layer drops only what it hid': (before, action, o) => {
    if (action.type !== 'setLayers' || selected(before) === selected(o)) return null;
    const hidden =
      (before.satellite !== null && !o.layers.satellites) || (before.event !== null && !o.layers[eventLayer(before.event)]);
    return hidden ? null : `${selected(before)} was dropped, but its layer is still on`;
  },
  'a feed update keeps the selected event while it lasts': (before, action, o) => {
    if (action.type !== 'eventsRefreshed' || !before.event) return null;
    const id = before.event.event.id;
    const fresh =
      before.event.kind === 'earthquake'
        ? action.earthquakes.find((quake) => quake.id === id)
        : action.naturalEvents.find((natural) => natural.id === id);
    if (!fresh) return o.event ? `the ${id} ended, but is still selected` : null;
    return same(o.event?.event, fresh) ? null : `the ${id} still shows the previous feed: ${point(o.event?.event ?? null)}`;
  },
  'cancel ends only a measurement': (before, action, o) => {
    if (action.type !== 'clearMeasurement') return null;
    const expected = before.measuring || before.measured.length > 0 ? 'nothing' : selected(before);
    return selected(o) === expected ? null : `${selected(o)} is selected`;
  },
};

export interface Failure {
  readonly rule: string;
  readonly message: string;
  readonly trace: readonly string[];
}

export interface Exploration {
  readonly states: number;
  readonly transitions: number;
  readonly failure: Failure | null;
  /** Labels of the actions that changed what a person sees at least once. */
  readonly effective: ReadonlySet<string>;
}

export function explore<S>(system: System<S>, actions: readonly LabeledAction[] = ACTIONS): Exploration {
  const states = new Map<string, S>();
  const reachedBy = new Map<string, { from: string; label: string }>();
  const effective = new Set<string>();
  let transitions = 0;
  const traceTo = (key: string): string[] => {
    const labels: string[] = [];
    for (let step = reachedBy.get(key); step; step = reachedBy.get(step.from)) labels.unshift(step.label);
    return labels;
  };
  const stop = (failure: Failure): Exploration => ({ states: states.size, transitions, failure, effective });

  const startKey = JSON.stringify(system.initial);
  states.set(startKey, system.initial);
  for (const [rule, check] of Object.entries(STATE_RULES)) {
    const message = check(system.observe(system.initial));
    if (message) return stop({ rule, message, trace: [] });
  }

  const queue = [startKey];
  for (let index = 0; index < queue.length; index++) {
    const key = queue[index];
    const state = states.get(key)!;
    const before = system.observe(state);
    for (const { label, action } of actions) {
      transitions++;
      const trace = () => [...traceTo(key), label];
      let next: S;
      try {
        next = system.step(state, action);
      } catch (error) {
        return stop({ rule: 'every step completes', message: String(error), trace: trace() });
      }
      const after = system.observe(next);
      if (!same(before, after)) effective.add(label);
      for (const [rule, check] of Object.entries(STATE_RULES)) {
        const message = check(after);
        if (message) return stop({ rule, message, trace: trace() });
      }
      for (const [rule, check] of Object.entries(STEP_RULES)) {
        const message = check(before, action, after);
        if (message) return stop({ rule, message, trace: trace() });
      }
      const nextKey = JSON.stringify(next);
      if (!states.has(nextKey)) {
        if (states.size >= 100_000) throw new Error('over 100,000 states: the model no longer stays finite');
        states.set(nextKey, next);
        reachedBy.set(nextKey, { from: key, label });
        queue.push(nextKey);
      }
    }
  }
  return { states: states.size, transitions, failure: null, effective };
}

export function formatFailure({ rule, message, trace }: Failure): string {
  const steps = trace.map((label, index) => `  ${index + 1}. ${label}`).join('\n');
  return `"${rule}" breaks after:\n${steps}\n${message}`;
}

function layerSwitch(layer: keyof SelectionLayers, visible: boolean): Partial<SelectionLayers> {
  const patch: Partial<SelectionLayers> = {};
  patch[layer] = visible;
  return patch;
}

function selected(o: Observation): string {
  if (o.satellite !== null) return `satellite ${o.satellite}`;
  if (o.event) return `the ${o.event.event.id}`;
  if (o.surface) return `the point ${point(o.surface)}`;
  if (o.measuring || o.measured.length > 0) return 'a measurement';
  return 'nothing';
}

function point(at: { lat: number; lon: number } | null): string {
  return at ? `${at.lat.toFixed(2)}, ${at.lon.toFixed(2)}` : 'nowhere';
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
