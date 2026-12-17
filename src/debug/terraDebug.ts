/**
 * window.__terra drives the running app and reads what it shows. `npm run drive` and the browser
 * tests use it. App.tsx loads this module only when the URL has ?debug, so nobody else downloads it.
 *
 *   __terra.state()             what a person sees, and the rules it breaks
 *   __terra.act(name, ...args)  run an action from actions.json the way the UI does
 *   __terra.idle()              wait until the camera settles
 *   __terra.freeze(iso)         pin the simulated time and stop the clock
 *   __terra.actions()           each action, with its arguments and an example
 *   __terra.rules()             every rule state() checks
 */
import { getLocationById } from '@/data/locations';
import type { EarthEngine, EngineObservation } from '@/engine/EarthEngine';
import { brokenRules, observeSelection, STATE_RULES, type Observation } from '@/engine/selectionRules';
import type { EventFeed, LayerSettings, PlanetaryEventSelection } from '@/types/terra';
import catalog from './actions.json';

type EngineMethod = {
  [K in keyof EarthEngine]: EarthEngine[K] extends (...args: never[]) => unknown ? K : never;
}[keyof EarthEngine];
type ActionName = keyof typeof catalog.actions;
/** Public engine methods that are not actions a person takes: readers, and calls the layout makes. */
type NotAction = 'observe' | 'getCameraViewState' | 'captureCleanSnapshotDataUrl' | 'setPlaceCardSize' | 'dispose';

type Assert<T extends true> = T;
type Unlisted = Exclude<EngineMethod, ActionName | NotAction>;
type NotEngineMethods = Exclude<ActionName | NotAction, EngineMethod>;
/** The type check fails, naming the method, when actions.json and the engine's public methods disagree. */
export type ActionsMatchEngine = Assert<
  [Unlisted | NotEngineMethods] extends [never] ? true : { unlisted: Unlisted; notEngineMethods: NotEngineMethods }
>;

/** Actions whose UI does more than the engine call, such as keeping the layer switches in step. */
export type AppActions = Pick<
  EarthEngine,
  'updateLayers' | 'selectSatellite' | 'selectPlanetaryEvent' | 'applyCameraPreset' | 'focusLocation'
>;

export interface DebugState {
  /** Textures are loaded and frames are being drawn. Rules are checked only once this is true. */
  readonly ready: boolean;
  readonly time: { readonly iso: string; readonly live: boolean; readonly playing: boolean; readonly scale: number };
  /** Rounded to about 10 m. */
  readonly camera: {
    readonly lat: number;
    readonly lon: number;
    readonly altitudeKm: number;
    readonly motion: EngineObservation['camera']['motion'];
    readonly framing: boolean;
  };
  readonly layers: LayerSettings;
  /** The selection as the rules see it: the HUD's telemetry, then the scene. */
  readonly selection: Observation;
  readonly feeds: Readonly<Record<'satellites' | 'earthquakes' | 'naturalEvents', FeedSummary>> & {
    readonly clouds: string;
    readonly aurora: string;
  };
  /** Each broken rule, as "rule: what is wrong". */
  readonly broken: readonly string[];
}

interface FeedSummary {
  readonly status: string;
  readonly count: number | null;
}

export interface TerraDebug {
  state(): DebugState;
  act(name: string, ...args: unknown[]): Promise<DebugState>;
  idle(timeoutMs?: number): Promise<boolean>;
  freeze(iso: string): DebugState;
  actions(): { name: string; args: string; example: string; does: string }[];
  rules(): string[];
}

declare global {
  interface Window {
    __terra?: TerraDebug;
  }
}

const CAMERA_RULES: Readonly<Record<string, (camera: EngineObservation['camera']) => string | null>> = {
  'the camera stays outside the planet': ({ distance }) =>
    Number.isFinite(distance) && distance > 1 ? null : `the camera is ${distance} Earth radii from the center`,
};

/** Install window.__terra. Returns a function that removes it. */
export function installDebugHook(engine: EarthEngine, appActions: () => AppActions | null): () => void {
  const hook: TerraDebug = {
    state: () => readState(engine),
    async act(name, ...args) {
      if (!isActionName(name)) {
        throw new Error(`Unknown action "${name}". Actions: ${Object.keys(catalog.actions).join(', ')}`);
      }
      const handlers: Partial<Record<ActionName, unknown>> = appActions() ?? {};
      const run = (handlers[name] ?? engine[name].bind(engine)) as (...values: unknown[]) => unknown;
      run(...resolveArgs(name, args, engine));
      // Let React commit what the action changed before reading the state.
      await nextFrame();
      await nextFrame();
      return readState(engine);
    },
    idle: (timeoutMs = 20_000) => settle(engine, timeoutMs),
    freeze(iso) {
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms)) throw new Error(`Not a time: "${iso}". Use ISO 8601, such as 2026-03-20T12:00:00Z.`);
      engine.setPlaying(false);
      engine.setSimulationDate(ms);
      return readState(engine);
    },
    actions: () => Object.entries(catalog.actions).map(([name, action]) => ({ name, ...action })),
    rules: () => [...Object.keys(STATE_RULES), ...Object.keys(CAMERA_RULES)],
  };
  window.__terra = hook;
  return () => {
    if (window.__terra === hook) delete window.__terra;
  };
}

function readState(engine: EarthEngine): DebugState {
  const seen = engine.observe();
  const { telemetry, camera } = seen;
  const selection = observeSelection(seen.layers, telemetry, seen.scene);
  const broken = Object.entries(CAMERA_RULES).flatMap(([rule, check]) => {
    const message = check(camera);
    return message ? [`${rule}: ${message}`] : [];
  });
  return {
    ready: seen.ready,
    time: {
      iso: new Date(telemetry.simulationDateMs).toISOString(),
      live: telemetry.isLiveUtc,
      playing: telemetry.isPlaying,
      scale: telemetry.timeScale,
    },
    camera: {
      lat: Math.round(camera.view.lat * 1e4) / 1e4,
      lon: Math.round(camera.view.lon * 1e4) / 1e4,
      altitudeKm: Math.round((camera.view.altKm ?? telemetry.cameraAltitudeKm) * 10) / 10,
      motion: camera.motion,
      framing: camera.framing,
    },
    layers: seen.layers,
    selection,
    feeds: {
      satellites: { status: telemetry.tleSyncStatus, count: telemetry.satellites.length },
      earthquakes: summarizeFeed(telemetry.earthquakes),
      naturalEvents: summarizeFeed(telemetry.naturalEvents),
      clouds: telemetry.cloudSyncStatus,
      aurora: telemetry.auroraSyncStatus,
    },
    broken: seen.ready ? [...brokenRules(selection), ...broken] : [],
  };
}

function summarizeFeed(feed: EventFeed<unknown>): FeedSummary {
  return { status: feed.status, count: 'items' in feed ? feed.items.length : null };
}

function isActionName(name: string): name is ActionName {
  return Object.hasOwn(catalog.actions, name);
}

/** Turn the words a person types into the values the engine takes. */
function resolveArgs(name: ActionName, args: unknown[], engine: EarthEngine): unknown[] {
  const [first, ...rest] = args;
  if (typeof first !== 'string') return args;
  if (name === 'focusLocation') {
    const place = getLocationById(first);
    if (!place) throw new Error(`No place "${first}". Ids are in src/data/locations.ts, or use coord-<lat>_<lon>.`);
    return [place, ...rest];
  }
  if (name === 'selectPlanetaryEvent') return [findEvent(first, engine), ...rest];
  if (name === 'setSimulationDate') {
    const ms = Date.parse(first);
    if (!Number.isFinite(ms)) throw new Error(`Not a time: "${first}"`);
    return [ms, ...rest];
  }
  return args;
}

function findEvent(id: string, engine: EarthEngine): PlanetaryEventSelection {
  const { earthquakes, naturalEvents } = engine.observe().telemetry;
  const quake = 'items' in earthquakes ? earthquakes.items.find((item) => item.id === id) : undefined;
  if (quake) return { kind: 'earthquake', event: quake };
  const natural = 'items' in naturalEvents ? naturalEvents.items.find((item) => item.id === id) : undefined;
  if (natural) return { kind: 'natural', event: natural };
  throw new Error(`No event "${id}" in the feeds (earthquakes ${earthquakes.status}, natural events ${naturalEvents.status}).`);
}

/** Resolve once the camera holds still or rides along steadily, the card frame has settled, and the app is ready. */
async function settle(engine: EarthEngine, timeoutMs: number): Promise<boolean> {
  // A selection reaches the card, and the card the frame, a few frames after the action.
  const quietMs = 400;
  const start = performance.now();
  let quietSince: number | null = null;
  while (performance.now() - start < timeoutMs) {
    const { ready, camera } = engine.observe();
    const now = performance.now();
    if (ready && !camera.framing && (camera.motion === 'still' || camera.motion === 'following')) {
      quietSince ??= now;
      if (now - quietSince >= quietMs) return true;
    } else {
      quietSince = null;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 50));
  }
  return false;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
