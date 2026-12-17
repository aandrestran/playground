import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  followedSatellite,
  isMeasuring,
  NO_SELECTION,
  reduceSelection,
  selectedEvent,
  selectedSatellite,
  syncSelectionView,
  type EventLayer,
  type SelectionAction,
  type SelectionLayers,
  type SelectionModel,
  type SelectionView,
} from '@/engine/selection';
import type { MeasurementEndpoint } from '@/types/terra';
import { ACTIONS, explore, formatFailure, START_LAYERS, type System } from './selectionRules';

/** The scene as the engine's SelectionView leaves it. */
interface Scene {
  readonly following: boolean;
  readonly highlight: number | null;
  readonly pin: { readonly lat: number; readonly lon: number } | null;
  readonly measured: readonly MeasurementEndpoint[];
  readonly eventLayers: Pick<SelectionLayers, EventLayer>;
}

interface World {
  readonly model: SelectionModel;
  readonly scene: Scene;
}

type Reduce = (model: SelectionModel, action: SelectionAction) => SelectionModel;
type Sync = (prev: SelectionModel, next: SelectionModel, view: SelectionView) => void;

/** The engine's selection: the reducer, plus a scene that records what syncSelectionView shows. */
function engineSelection({ reduce = reduceSelection, sync = syncSelectionView }: { reduce?: Reduce; sync?: Sync } = {}): System<World> {
  const { earthquakes, naturalEvents, wildfires } = START_LAYERS;
  return {
    initial: {
      model: { selection: NO_SELECTION, layers: START_LAYERS },
      scene: { following: false, highlight: null, pin: null, measured: [], eventLayers: { earthquakes, naturalEvents, wildfires } },
    },
    step({ model, scene }, action) {
      const next = reduce(model, action);
      let shown = scene;
      sync(model, next, {
        setFollowMode(following) {
          // Each call restarts the camera's approach, or flies it back to orbit.
          if (followedSatellite(next.selection) === followedSatellite(model.selection)) {
            throw new Error('setFollowMode ran although the followed satellite did not change');
          }
          shown = { ...shown, following };
        },
        setSelectedSatellite: (highlight) => (shown = { ...shown, highlight }),
        setPin: (pin) => (shown = { ...shown, pin }),
        setMeasurement: (measured) => (shown = { ...shown, measured }),
        setEventLayers: (eventLayers) => (shown = { ...shown, eventLayers: { ...eventLayers } }),
      });
      return { model: next, scene: shown };
    },
    observe({ model: { selection, layers }, scene }) {
      return {
        layers,
        satellite: selectedSatellite(selection),
        following: followedSatellite(selection),
        surface:
          selection.kind === 'surface'
            ? {
                lat: selection.lat,
                lon: selection.lon,
                place: selection.matchedLocation?.id ?? null,
                keepClearOfCard: selection.keepClearOfCard,
              }
            : null,
        event: selectedEvent(selection),
        measuring: isMeasuring(selection),
        cameraFollowing: scene.following,
        highlight: scene.highlight,
        pin: scene.pin,
        measured: scene.measured,
        eventLayersShown: scene.eventLayers,
      };
    },
  };
}

describe('selection on the globe', () => {
  it('keeps every rule in every reachable state', () => {
    const result = explore(engineSelection());
    expect(result.failure && formatFailure(result.failure)).toBeNull();
    // Each action changes what a person sees somewhere, except the point the engine must ignore.
    const idle = ACTIONS.map(({ label }) => label).filter((label) => !result.effective.has(label));
    expect(idle).toEqual(['inspect an invalid point']);
  });

  // The checker must catch the bugs that reached review. Each case puts one back.
  it('finds a Shift+click that leaves the camera following (fixed in bcbdd51)', () => {
    const result = explore(
      engineSelection({
        sync: (prev, next, view) =>
          syncSelectionView(prev, next, next.selection.kind === 'measurement' ? { ...view, setFollowMode() {} } : view),
      }),
    );
    expect(result.failure?.rule).toBe('the camera follows exactly when a satellite is followed');
    expect(result.failure?.trace).toEqual(['follow the ISS', 'Shift+click Paris']);
  });

  it('finds a satellite that stays selected on a hidden layer (fixed in 584ead4)', () => {
    const result = explore(
      engineSelection({
        reduce: (model, action) =>
          action.type === 'setLayers' && action.layers.satellites === false && model.selection.kind === 'satellite'
            ? { ...model, layers: { ...model.layers, satellites: false } }
            : reduceSelection(model, action),
      }),
    );
    expect(result.failure?.rule).toBe('what is selected stays visible');
    expect(result.failure?.trace).toEqual(['follow the ISS', 'hide satellites']);
  });

  it('lets the engine change the scene only through syncSelectionView', () => {
    const source = readFileSync(new URL('../EarthEngine.ts', import.meta.url), 'utf8');
    const viewStart = source.indexOf('private readonly selectionView: SelectionView = {');
    const viewEnd = source.indexOf('\n  };', viewStart);
    expect(viewStart).toBeGreaterThan(-1);
    const sceneCalls =
      /\b(?:cameraController\??\.setFollowMode|satelliteSystem\??\.setSelected|landmarkLayer\??\.(?:setPin|clearPin)|measurementLayer\??\.(?:setStart|setEnd|clear)|planetaryEventsLayer\??\.setVisibility)\(/g;
    const calls = [...source.matchAll(sceneCalls)];
    const outside = calls
      .filter(({ index }) => index < viewStart || index > viewEnd)
      .map(({ index, 0: call }) => `EarthEngine.ts:${source.slice(0, index).split('\n').length} ${call}`);
    expect(outside, 'Change the selection with dispatch(); syncSelectionView updates the scene').toEqual([]);
    expect(calls.length, 'the view itself still makes each scene call').toBe(8);
  });
});
