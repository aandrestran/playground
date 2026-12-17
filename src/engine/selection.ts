import type {
  GeoLocation,
  LayerSettings,
  LiveEarthquake,
  LiveNaturalEvent,
  MeasurementEndpoint,
  PlanetaryEventSelection,
} from '../types/terra';
import { normalizeLongitude } from './math/geo';

/**
 * What is selected on the globe, as one value: one thing at a time, so states such as
 * "following a satellite while measuring" cannot be written down.
 *
 * Change it only with reduceSelection, and show it with syncSelectionView.
 * src/engine/__tests__/selection.test.ts checks every reachable sequence of actions.
 */
export type Selection =
  | { readonly kind: 'none' }
  | SurfaceSelection
  | PlanetaryEventSelection
  | { readonly kind: 'satellite'; readonly noradId: number; readonly following: boolean }
  | { readonly kind: 'measurement'; readonly points: MeasurementPoints };

export interface SurfaceSelection {
  readonly kind: 'surface';
  readonly lat: number;
  readonly lon: number;
  readonly matchedLocation?: GeoLocation;
  /** Frame the pin clear of the place card. See SurfaceInspection.keepClearOfCard. */
  readonly keepClearOfCard: boolean;
}

/** A measurement with fewer than two points is still open: the next click adds a point. */
export type MeasurementPoints =
  | readonly []
  | readonly [MeasurementEndpoint]
  | readonly [MeasurementEndpoint, MeasurementEndpoint];

export type SelectionLayers = Pick<LayerSettings, 'satellites' | EventLayer>;
export type EventLayer = 'earthquakes' | 'naturalEvents' | 'wildfires';

export interface SelectionModel<L extends SelectionLayers = SelectionLayers> {
  readonly selection: Selection;
  readonly layers: L;
}

export type SelectionAction =
  /** A click on the globe or a landmark, or a place chosen in search. */
  | { readonly type: 'inspect'; readonly lat: number; readonly lon: number; readonly matchedLocation?: GeoLocation }
  | { readonly type: 'selectEvent'; readonly event: PlanetaryEventSelection }
  | { readonly type: 'selectSatellite'; readonly noradId: number; readonly follow: boolean }
  | { readonly type: 'toggleFollow'; readonly noradId: number }
  /** Shift+click, or any click while a measurement is open. */
  | { readonly type: 'dropMeasurementPoint'; readonly endpoint: MeasurementEndpoint }
  | { readonly type: 'startMeasurement'; readonly start?: MeasurementEndpoint }
  | { readonly type: 'clearMeasurement' }
  | { readonly type: 'clear' }
  | { readonly type: 'zoomCloser' }
  /** The camera flies to a view that the selection did not choose: a preset or a shared view. */
  | { readonly type: 'cameraFlight' }
  | { readonly type: 'setLayers'; readonly layers: Partial<SelectionLayers> }
  | {
      readonly type: 'eventsRefreshed';
      readonly earthquakes: readonly LiveEarthquake[];
      readonly naturalEvents: readonly LiveNaturalEvent[];
    };

export const NO_SELECTION: Selection = { kind: 'none' };
const NO_POINTS: MeasurementPoints = [];
const SELECTION_LAYERS = ['satellites', 'earthquakes', 'naturalEvents', 'wildfires'] as const;
const EVENT_LAYERS = ['earthquakes', 'naturalEvents', 'wildfires'] as const;

/** The layer that draws a planetary event, which must be on while the event is selected. */
export function eventLayer(event: PlanetaryEventSelection): EventLayer {
  if (event.kind === 'earthquake') return 'earthquakes';
  return event.event.category === 'wildfires' ? 'wildfires' : 'naturalEvents';
}

export function reduceSelection<L extends SelectionLayers>(
  model: SelectionModel<L>,
  action: SelectionAction,
): SelectionModel<L> {
  const { selection, layers } = model;
  switch (action.type) {
    case 'inspect': {
      if (!Number.isFinite(action.lat) || !Number.isFinite(action.lon)) return model;
      // A tap beside a framed place keeps the frame, so the new point stays under the finger.
      const keepClearOfCard =
        Boolean(action.matchedLocation) || (selection.kind === 'surface' && selection.keepClearOfCard);
      return {
        layers,
        selection: {
          kind: 'surface',
          lat: Math.min(90, Math.max(-90, action.lat)),
          lon: normalizeLongitude(action.lon),
          matchedLocation: action.matchedLocation,
          keepClearOfCard,
        },
      };
    }
    case 'selectEvent':
      return { layers: withLayerOn(layers, eventLayer(action.event)), selection: action.event };
    case 'selectSatellite':
      return {
        layers: withLayerOn(layers, 'satellites'),
        selection: { kind: 'satellite', noradId: action.noradId, following: action.follow },
      };
    case 'toggleFollow':
      if (selection.kind === 'satellite' && selection.noradId === action.noradId && selection.following) {
        return { layers, selection: { ...selection, following: false } };
      }
      return reduceSelection(model, { type: 'selectSatellite', noradId: action.noradId, follow: true });
    case 'dropMeasurementPoint': {
      const points: MeasurementPoints =
        selection.kind === 'measurement' && selection.points.length === 1
          ? [selection.points[0], action.endpoint]
          : [action.endpoint];
      return { layers, selection: { kind: 'measurement', points } };
    }
    case 'startMeasurement':
      return { layers, selection: { kind: 'measurement', points: action.start ? [action.start] : NO_POINTS } };
    case 'clearMeasurement':
      return selection.kind === 'measurement' ? { layers, selection: NO_SELECTION } : model;
    case 'clear':
      return selection.kind === 'none' ? model : { layers, selection: NO_SELECTION };
    case 'zoomCloser':
      if (selection.kind !== 'surface' || selection.keepClearOfCard) return model;
      return { layers, selection: { ...selection, keepClearOfCard: true } };
    case 'cameraFlight':
      if (selection.kind === 'surface' && selection.keepClearOfCard) {
        return { layers, selection: { ...selection, keepClearOfCard: false } };
      }
      if (selection.kind === 'satellite' && selection.following) {
        return { layers, selection: { ...selection, following: false } };
      }
      return model;
    case 'setLayers': {
      let next = layers;
      for (const key of SELECTION_LAYERS) {
        const visible = action.layers[key];
        if (visible !== undefined && visible !== next[key]) next = { ...next, [key]: visible };
      }
      if (next === layers) return model;
      return { layers: next, selection: isVisible(selection, next) ? selection : NO_SELECTION };
    }
    case 'eventsRefreshed': {
      if (selection.kind !== 'earthquake' && selection.kind !== 'natural') return model;
      const fresh = refreshedEvent(selection, action);
      return { layers, selection: fresh && isVisible(fresh, layers) ? fresh : NO_SELECTION };
    }
  }
}

export function followedSatellite(selection: Selection): number | null {
  return selection.kind === 'satellite' && selection.following ? selection.noradId : null;
}

export function selectedSatellite(selection: Selection): number | null {
  return selection.kind === 'satellite' ? selection.noradId : null;
}

export function selectedEvent(selection: Selection): PlanetaryEventSelection | null {
  return selection.kind === 'earthquake' || selection.kind === 'natural' ? selection : null;
}

export function isMeasuring(selection: Selection): boolean {
  return selection.kind === 'measurement' && selection.points.length < 2;
}

export function measurementPoints(selection: Selection): MeasurementPoints {
  return selection.kind === 'measurement' ? selection.points : NO_POINTS;
}

/** Where the landmark pin stands: on the inspected point or on the selected event. */
export function selectionPin(selection: Selection): { lat: number; lon: number } | null {
  if (selection.kind === 'surface') return { lat: selection.lat, lon: selection.lon };
  const event = selectedEvent(selection);
  return event ? { lat: event.event.lat, lon: event.event.lon } : null;
}

/** The parts of the scene that show the selection. */
export interface SelectionView {
  /** Not idempotent: turning it on starts a fresh approach, and turning it off flies back to orbit. */
  setFollowMode(active: boolean): void;
  setSelectedSatellite(noradId: number | null): void;
  setPin(pin: { lat: number; lon: number } | null): void;
  setMeasurement(points: MeasurementPoints): void;
  setEventLayers(visible: Pick<SelectionLayers, EventLayer>): void;
}

/** Brings the view from showing `prev` to showing `next`. */
export function syncSelectionView(prev: SelectionModel, next: SelectionModel, view: SelectionView): void {
  const following = followedSatellite(next.selection);
  if (following !== followedSatellite(prev.selection)) view.setFollowMode(following !== null);
  view.setSelectedSatellite(selectedSatellite(next.selection));
  view.setPin(selectionPin(next.selection));
  const points = measurementPoints(next.selection);
  if (points !== measurementPoints(prev.selection)) view.setMeasurement(points);
  if (EVENT_LAYERS.some((key) => next.layers[key] !== prev.layers[key])) {
    view.setEventLayers({
      earthquakes: next.layers.earthquakes,
      naturalEvents: next.layers.naturalEvents,
      wildfires: next.layers.wildfires,
    });
  }
}

function withLayerOn<L extends SelectionLayers>(layers: L, key: keyof SelectionLayers): L {
  return layers[key] ? layers : { ...layers, [key]: true };
}

function isVisible(selection: Selection, layers: SelectionLayers): boolean {
  if (selection.kind === 'satellite') return layers.satellites;
  const event = selectedEvent(selection);
  return event ? layers[eventLayer(event)] : true;
}

function refreshedEvent(
  selected: PlanetaryEventSelection,
  feeds: { earthquakes: readonly LiveEarthquake[]; naturalEvents: readonly LiveNaturalEvent[] },
): PlanetaryEventSelection | null {
  if (selected.kind === 'earthquake') {
    const event = feeds.earthquakes.find((quake) => quake.id === selected.event.id);
    return event ? { kind: 'earthquake', event } : null;
  }
  const event = feeds.naturalEvents.find((natural) => natural.id === selected.event.id);
  return event ? { kind: 'natural', event } : null;
}
