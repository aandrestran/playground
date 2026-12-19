/**
 * Checks the selection rules (src/engine/selectionRules.ts) on every sequence of actions.
 *
 * explore() tries every sequence of ACTIONS from a fresh start, breadth first, and checks the
 * rules after every step. A broken rule comes back with the shortest sequence that breaks it.
 * When you add a way to select something, add its action here, and a rule if it needs one.
 */
import type { SelectionAction, SelectionLayers } from '@/engine/selection';
import { same, STATE_RULES, STEP_RULES, type Observation } from '@/engine/selectionRules';
import type { GeoLocation, LiveEarthquake, LiveNaturalEvent, MeasurementEndpoint } from '@/types/terra';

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
