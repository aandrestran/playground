/**
 * window.__terra drives the running app and reads what it shows. `npm run drive` and the browser
 * tests use it. App.tsx loads this module only when the URL has ?debug, so nobody else downloads it.
 *
 *   __terra.state()             what a person sees, and the rules it breaks
 *   __terra.act(name, ...args)  run an action from actions.json the way the UI does
 *   __terra.idle()              wait until the camera settles and an opened link's selection shows
 *   __terra.freeze(iso)         pin the simulated time and stop the clock
 *   __terra.actions()           each action, with its arguments and an example
 *   __terra.rules()             every rule state() checks
 */
import { getLocationById } from '@/data/locations';
import type { EarthEngine, EngineObservation } from '@/engine/EarthEngine';
import { findEvent } from '@/engine/eventFeeds';
import { brokenRules, observeSelection, STATE_RULES, type Observation } from '@/engine/selectionRules';
import { parseShareLink } from '@/engine/shareLink';
import type { EventFeed, LayerSettings, PlanetaryEventSelection } from '@/types/terra';
import catalog from './actions.json';

type EngineMethod = {
  [K in keyof EarthEngine]: EarthEngine[K] extends (...args: never[]) => unknown ? K : never;
}[keyof EarthEngine];
type ActionName = keyof typeof catalog.actions;
/** Public engine methods that are not actions a person takes: readers, and calls the layout makes. */
type NotAction =
  | 'observe'
  | 'getCameraViewState'
  | 'getSharedState'
  | 'getSatellitePassSources'
  | 'captureCleanSnapshotDataUrl'
  | 'setPlaceCardSize'
  | 'dispose';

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
  | 'updateLayers'
  | 'selectSatellite'
  | 'toggleFollowSatellite'
  | 'selectPlanetaryEvent'
  | 'applyCameraPreset'
  | 'focusLocation'
  | 'restoreViewState'
  | 'openSharedLink'
  | 'watchSatellitePass'
  | 'jumpToNextSolarEclipse'
>;

/** What App.tsx gives the hook: the HUD's handlers for those actions, and what its own controls show. */
export interface DebugApp {
  readonly actions: AppActions;
  /** The layers the Layers drawer shows, which the hook checks against the ones the globe draws. */
  readonly layers: LayerSettings;
}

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
  /**
   * Share links: opened, how many the page has opened; restoring, while the last one's selection
   * waits for its feed; problems, the parts of it the app could not show.
   */
  readonly link: EngineObservation['link'];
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

/** Rules between the app's own controls and the engine, which keep separate copies of some state. */
const APP_RULES: Readonly<Record<string, (shown: LayerSettings, drawn: LayerSettings) => string | null>> = {
  'the layer switches show what the globe draws': (shown, drawn) => {
    const differ = (Object.keys(drawn) as (keyof LayerSettings)[]).filter((key) => shown[key] !== drawn[key]);
    return differ.length === 0
      ? null
      : differ.map((key) => `${key} is ${String(shown[key])} in the drawer and ${String(drawn[key])} on the globe`).join('; ');
  },
};

/** Install window.__terra. Returns a function that removes it. */
export function installDebugHook(engine: EarthEngine, app: () => DebugApp | null): () => void {
  const hook: TerraDebug = {
    state: () => readState(engine, app()),
    async act(name, ...args) {
      if (!isActionName(name)) {
        throw new Error(`Unknown action "${name}". Actions: ${Object.keys(catalog.actions).join(', ')}`);
      }
      const values = resolveArgs(name, args, engine);
      const handlers: Partial<Record<ActionName, unknown>> = app()?.actions ?? {};
      const run = (handlers[name] ?? engine[name].bind(engine)) as (...values: unknown[]) => unknown;
      run(...values);
      // Let React commit what the action changed before reading the state.
      await nextFrame();
      await nextFrame();
      return readState(engine, app());
    },
    idle: (timeoutMs = 20_000) => settle(engine, timeoutMs),
    freeze(iso) {
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms)) throw new Error(`Not a time: "${iso}". Use ISO 8601, such as 2026-03-20T12:00:00Z.`);
      engine.setPlaying(false);
      engine.setSimulationDate(ms);
      return readState(engine, app());
    },
    actions: () => Object.entries(catalog.actions).map(([name, action]) => ({ name, ...action })),
    rules: () => [...Object.keys(STATE_RULES), ...Object.keys(CAMERA_RULES), ...Object.keys(APP_RULES)],
  };
  window.__terra = hook;
  return () => {
    if (window.__terra === hook) delete window.__terra;
  };
}

function readState(engine: EarthEngine, app: DebugApp | null): DebugState {
  const seen = engine.observe();
  const { telemetry, camera } = seen;
  const selection = observeSelection(seen.layers, telemetry, seen.scene);
  const broken = [
    ...Object.entries(CAMERA_RULES).map(([rule, check]) => [rule, check(camera)] as const),
    ...Object.entries(APP_RULES).map(([rule, check]) => [rule, app && check(app.layers, seen.layers)] as const),
  ].flatMap(([rule, message]) => (message ? [`${rule}: ${message}`] : []));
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
    link: seen.link,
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
  if (name === 'updateLayers') return [checkedLayers(first, engine.observe().layers), ...rest];
  if (typeof first !== 'string') return args;
  if (name === 'focusLocation') {
    const place = getLocationById(first);
    if (!place) throw new Error(`No place "${first}". Ids are in src/data/locations.ts, or use coord-<lat>_<lon>.`);
    return [place, ...rest];
  }
  if (name === 'selectPlanetaryEvent') return [findLoadedEvent(first, engine), ...rest];
  if (name === 'openSharedLink') {
    const link = first.includes('#') ? parseShareLink(first.slice(first.indexOf('#'))) : null;
    if (!link) throw new Error(`Not a share link: "${first}". Give the link, or its part from #, with lat and lon.`);
    return [link, ...rest];
  }
  if (name === 'setSimulationDate' || name === 'watchSatellitePass') {
    const ms = Date.parse(first);
    if (!Number.isFinite(ms)) throw new Error(`Not a time: "${first}"`);
    return [ms, ...rest];
  }
  return args;
}

/**
 * A layer patch whose values each have their layer's type. Without the check `satellites=off` would reach the
 * engine as the word "off", which it keeps, and which reads as on.
 */
function checkedLayers(patch: unknown, layers: LayerSettings): Partial<LayerSettings> {
  const names = Object.keys(layers).join(', ');
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
    throw new Error(`updateLayers takes layer=value words, such as satellites=false. Layers: ${names}`);
  }
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(layers, key)) throw new Error(`No layer "${key}". Layers: ${names}`);
    const kind = typeof layers[key as keyof LayerSettings];
    if (typeof value !== kind) {
      throw new Error(`${key} takes ${kind === 'boolean' ? 'true or false' : `a ${kind}`}, not ${JSON.stringify(value)}`);
    }
  }
  return patch as Partial<LayerSettings>;
}

function findLoadedEvent(id: string, engine: EarthEngine): PlanetaryEventSelection {
  const { earthquakes, naturalEvents } = engine.observe().telemetry;
  const event = findEvent(id, { earthquakes, naturalEvents });
  if (event) return event;
  throw new Error(`No event "${id}" in the feeds (earthquakes ${earthquakes.status}, natural events ${naturalEvents.status}).`);
}

/** Resolve once the camera holds still or rides along steadily, the card frame has settled, and the app is ready. */
async function settle(engine: EarthEngine, timeoutMs: number): Promise<boolean> {
  // A selection reaches the card, and the card the frame, a few frames after the action.
  const quietMs = 400;
  const start = performance.now();
  let quietSince: number | null = null;
  while (performance.now() - start < timeoutMs) {
    const { ready, camera, link } = engine.observe();
    const now = performance.now();
    if (ready && !link.restoring && !camera.framing && (camera.motion === 'still' || camera.motion === 'following')) {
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
