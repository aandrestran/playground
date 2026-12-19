/**
 * The rules of selecting things on the globe, written against what a person sees.
 *
 * Two checks hold the code to them. The model check (src/engine/__tests__/selection.test.ts)
 * tries every sequence of actions on the selection reducer. The debug hook
 * (src/debug/terraDebug.ts) checks the state rules in the running app, which is how
 * `npm run drive` finds a broken rule. Add a rule here when you add a way to select something.
 */
import { eventLayer, type EventLayer, type SelectionAction, type SelectionLayers } from '@/engine/selection';
import type { MeasurementEndpoint, PlanetaryEventSelection, SurfaceInspection } from '@/types/terra';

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

/** The parts of the HUD's telemetry that describe the selection. */
export interface SelectionTelemetry {
  readonly selectedSatelliteId: number | null;
  readonly followingSatelliteId: number | null;
  readonly inspection: Pick<SurfaceInspection, 'lat' | 'lon' | 'matchedLocation' | 'keepClearOfCard'> | null;
  readonly selectedEvent: PlanetaryEventSelection | null;
  readonly isMeasuring: boolean;
}

/** What the scene shows of the selection. */
export interface SceneReadout {
  /** The camera follows a satellite, or is flying in to follow one. */
  readonly following: boolean;
  readonly highlight: number | null;
  readonly pin: { readonly lat: number; readonly lon: number } | null;
  readonly measured: readonly MeasurementEndpoint[];
  readonly eventLayers: Pick<SelectionLayers, EventLayer>;
}

/** See the selection as a person does: through the HUD's telemetry and the scene. */
export function observeSelection(layers: SelectionLayers, telemetry: SelectionTelemetry, scene: SceneReadout): Observation {
  const { inspection } = telemetry;
  return {
    layers: {
      satellites: layers.satellites,
      earthquakes: layers.earthquakes,
      naturalEvents: layers.naturalEvents,
      wildfires: layers.wildfires,
    },
    satellite: telemetry.selectedSatelliteId,
    following: telemetry.followingSatelliteId,
    surface: inspection
      ? {
          lat: inspection.lat,
          lon: inspection.lon,
          place: inspection.matchedLocation?.id ?? null,
          keepClearOfCard: inspection.keepClearOfCard,
        }
      : null,
    event: telemetry.selectedEvent,
    measuring: telemetry.isMeasuring,
    cameraFollowing: scene.following,
    highlight: scene.highlight,
    pin: scene.pin,
    measured: scene.measured,
    eventLayersShown: scene.eventLayers,
  };
}

export type StateRule = (seen: Observation) => string | null;
export type StepRule = (before: Observation, action: SelectionAction, after: Observation) => string | null;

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

/** Each state rule the observation breaks, as "rule: what is wrong". */
export function brokenRules(seen: Observation): string[] {
  return Object.entries(STATE_RULES).flatMap(([rule, check]) => {
    const message = check(seen);
    return message ? [`${rule}: ${message}`] : [];
  });
}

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

/** What is selected, in words. */
export function selected(o: Observation): string {
  if (o.satellite !== null) return `satellite ${o.satellite}`;
  if (o.event) return `the ${o.event.event.id}`;
  if (o.surface) return `the point ${point(o.surface)}`;
  if (o.measuring || o.measured.length > 0) return 'a measurement';
  return 'nothing';
}

export function point(at: { lat: number; lon: number } | null): string {
  return at ? `${at.lat.toFixed(2)}, ${at.lon.toFixed(2)}` : 'nowhere';
}

/** Equal as JSON: the same values, in the same order. */
export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
