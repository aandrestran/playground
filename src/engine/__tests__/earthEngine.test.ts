import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EarthEngine } from '@/engine/EarthEngine';
import { NOT_LOADED } from '@/engine/eventFeeds';
import { NO_SELECTION, type Selection, type SelectionView } from '@/engine/selection';
import { brokenRules, observeSelection } from '@/engine/selectionRules';
import { DEFAULT_LAYERS, SETTING_LIMITS } from '@/engine/settings';
import type { ParsedLink } from '@/engine/shareLink';

interface MockEngineFields {
  renderer: null;
  postProcessing: { render: () => void };
  camera: THREE.PerspectiveCamera;
  placeFraming: { moving: boolean; update: (dtSec: number) => void };
  eclipticTiltGroup: THREE.Group;
  earthSpinGroup: THREE.Group;
  sunLight: THREE.DirectionalLight;
  textures: { sampleElevationMeters: () => { elevationM: number; isOcean: boolean } } | null;
  liveCloudTexture: null;
  earthMaterial: null;
  cloudMesh: null;
  cloudMaterial: null;
  atmosphereMesh: null;
  atmosphereMaterial: null;
  auroraLayer: null;
  countryBorders: null;
  loadingBorders: boolean;
  sunSystem: null;
  moonSystem: null;
  layers: typeof DEFAULT_LAYERS;
  simulationDateMs: number;
  isLiveUtc: boolean;
  isPlaying: boolean;
  timeScale: number;
  cloudOffset: number;
  lastFrameMs: number;
  elapsedSec: number;
  fpsSamples: number;
  fpsWindowStart: number;
  currentFps: number;
  lastTelemetryEmitMs: number;
  rafId: number | null;
  frameTimerId: number | null;
  disposed: boolean;
  contextLost: boolean;
  isSoftwareRenderer: boolean;
  consecutiveTickErrors: number;
  selection: Selection;
  selectionView: SelectionView;
  earthquakes: typeof NOT_LOADED;
  naturalEvents: typeof NOT_LOADED;
  cameraController: {
    following: boolean;
    motion: 'still' | 'flying' | 'following' | 'approaching';
    controls: { target: THREE.Vector3 };
    setFollowMode: (active: boolean) => void;
    flyToDirection: (dir: THREE.Vector3, distance: number, target?: THREE.Vector3, duration?: number) => void;
    update: (dtSec: number, followPos: THREE.Vector3 | null) => void;
  };
  satelliteSystem: {
    getSelected: () => number | null;
    setSelected: (id: number | null) => void;
    getTelemetryList: () => never[];
    update: () => void;
    getWorldPosition: () => THREE.Vector3 | null;
  };
  landmarkLayer: {
    getPin: () => { lat: number; lon: number } | null;
    setPin: (lat: number, lon: number) => void;
    clearPin: () => void;
    setLandmarksVisible: (visible: boolean) => void;
    update: () => void;
  };
  measurementLayer: null;
  planetaryEventsLayer: {
    getVisibility: () => { earthquakes: boolean; naturalEvents: boolean; wildfires: boolean };
    setVisibility: (v: { earthquakes: boolean; naturalEvents: boolean; wildfires: boolean }) => void;
    update: () => void;
  };
  tleSyncStatus: 'syncing';
  cloudSyncStatus: 'syncing';
  cloudSourceLabel: string;
  auroraSyncStatus: 'syncing';
  ovationGrid: null;
  kpIndex: null;
  geomagneticScale: string;
  auroraMaxProb: null;
  auroraObservationIso: null;
  pendingLinkSelection: null;
  linkProblems: readonly string[];
  linksOpened: number;
  linkAnnouncementPending: boolean;
  tmpSunWorld: THREE.Vector3;
  tmpSunLocal: THREE.Vector3;
  tmpMoonPosWorld: THREE.Vector3;
  tmpSatWorld: THREE.Vector3;
  invSpinQuat: THREE.Quaternion;
  onTelemetry: () => void;
  onProgress: () => void;
}

function createHeadlessEngine(overrides: Partial<MockEngineFields> = {}): {
  engine: EarthEngine;
  fields: MockEngineFields;
} {
  const eclipticTiltGroup = new THREE.Group();
  const earthSpinGroup = new THREE.Group();
  eclipticTiltGroup.add(earthSpinGroup);
  eclipticTiltGroup.updateMatrixWorld(true);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  camera.position.set(0, 0, 3);

  let selectedSat: number | null = null;
  let pin: { lat: number; lon: number } | null = null;
  const layers = { ...DEFAULT_LAYERS };
  let eventVisibility = {
    earthquakes: layers.earthquakes,
    naturalEvents: layers.naturalEvents,
    wildfires: layers.wildfires,
  };

  const cameraController: MockEngineFields['cameraController'] = {
    following: false,
    motion: 'still',
    controls: { target: new THREE.Vector3() },
    setFollowMode(active: boolean) {
      this.following = active;
    },
    flyToDirection() {
      // Mirrors CameraController.flyToDirection() clearing follow mode
      this.following = false;
      this.motion = 'flying';
    },
    update() {
      // No-op in headless clock tests
    },
  };

  const satelliteSystem: MockEngineFields['satelliteSystem'] = {
    getSelected: () => selectedSat,
    setSelected: (id) => {
      selectedSat = id;
    },
    getTelemetryList: () => [],
    update: () => undefined,
    getWorldPosition: () => null,
  };

  const landmarkLayer: MockEngineFields['landmarkLayer'] = {
    getPin: () => pin,
    setPin: (lat, lon) => {
      pin = { lat, lon };
    },
    clearPin: () => {
      pin = null;
    },
    setLandmarksVisible: () => undefined,
    update: () => undefined,
  };

  const planetaryEventsLayer: MockEngineFields['planetaryEventsLayer'] = {
    getVisibility: () => ({ ...eventVisibility }),
    setVisibility: (v) => {
      eventVisibility = { ...v };
    },
    update: () => undefined,
  };

  const selectionView: SelectionView = {
    setFollowMode: (active) => cameraController.setFollowMode(active),
    setSelectedSatellite: (noradId) => satelliteSystem.setSelected(noradId),
    setPin: (nextPin) => (nextPin ? landmarkLayer.setPin(nextPin.lat, nextPin.lon) : landmarkLayer.clearPin()),
    setMeasurement: () => undefined,
    setEventLayers: (v) => planetaryEventsLayer.setVisibility(v),
  };

  const fields: MockEngineFields = {
    renderer: null,
    postProcessing: { render: () => undefined },
    camera,
    placeFraming: { moving: false, update: () => undefined },
    eclipticTiltGroup,
    earthSpinGroup,
    sunLight: new THREE.DirectionalLight(),
    textures: { sampleElevationMeters: () => ({ elevationM: 0, isOcean: false }) },
    liveCloudTexture: null,
    earthMaterial: null,
    cloudMesh: null,
    cloudMaterial: null,
    atmosphereMesh: null,
    atmosphereMaterial: null,
    auroraLayer: null,
    countryBorders: null,
    loadingBorders: false,
    sunSystem: null,
    moonSystem: null,
    layers,
    simulationDateMs: Date.parse('2026-03-20T12:00:00Z'),
    isLiveUtc: true,
    isPlaying: true,
    timeScale: 1,
    cloudOffset: 0,
    lastFrameMs: 1000,
    elapsedSec: 0,
    fpsSamples: 0,
    fpsWindowStart: 0,
    currentFps: 60,
    lastTelemetryEmitMs: 0,
    rafId: 1,
    frameTimerId: null,
    disposed: false,
    contextLost: false,
    isSoftwareRenderer: false,
    consecutiveTickErrors: 0,
    selection: NO_SELECTION,
    selectionView,
    earthquakes: NOT_LOADED,
    naturalEvents: NOT_LOADED,
    cameraController,
    satelliteSystem,
    landmarkLayer,
    measurementLayer: null,
    planetaryEventsLayer,
    tleSyncStatus: 'syncing',
    cloudSyncStatus: 'syncing',
    cloudSourceLabel: 'NASA mosaic',
    auroraSyncStatus: 'syncing',
    ovationGrid: null,
    kpIndex: null,
    geomagneticScale: 'Syncing',
    auroraMaxProb: null,
    auroraObservationIso: null,
    pendingLinkSelection: null,
    linkProblems: [],
    linksOpened: 0,
    linkAnnouncementPending: false,
    tmpSunWorld: new THREE.Vector3(),
    tmpSunLocal: new THREE.Vector3(),
    tmpMoonPosWorld: new THREE.Vector3(),
    tmpSatWorld: new THREE.Vector3(),
    invSpinQuat: new THREE.Quaternion(),
    onTelemetry: () => undefined,
    onProgress: () => undefined,
    ...overrides,
  };

  const engine = Object.create(EarthEngine.prototype) as EarthEngine;
  Object.assign(engine, fields);
  return { engine, fields: engine as unknown as MockEngineFields };
}

describe('EarthEngine clock observation and pass-watch selection invariants', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('observe() and getSharedState() report elapsed simulation time without mutating engine state', () => {
    const t0 = Date.parse('2026-03-20T12:00:00.000Z');
    const { engine, fields } = createHeadlessEngine({
      simulationDateMs: t0,
      isLiveUtc: true,
      isPlaying: true,
      timeScale: 1,
      lastFrameMs: 1000,
    });

    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(t0 + 2500);
    const perfNowSpy = vi.spyOn(performance, 'now').mockReturnValue(3500);

    // Live UTC: reflects elapsed wall clock even while SwiftShader rAF tick hasn't run yet, without mutating fields
    const liveObs = engine.observe();
    expect(liveObs.telemetry.simulationDateMs).toBe(t0 + 2500);
    expect(fields.simulationDateMs).toBe(t0);
    expect(fields.lastFrameMs).toBe(1000);

    // Non-live running forward (+60x) and backward (-60x)
    fields.isLiveUtc = false;
    fields.timeScale = 60;
    perfNowSpy.mockReturnValue(3000); // +2000 ms elapsed since lastFrameMs = 1000
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0 + 120_000);
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0 + 120_000); // repeated calls do not double-count
    expect(fields.simulationDateMs).toBe(t0);
    expect(fields.lastFrameMs).toBe(1000);

    // getSharedState() also projects elapsed fixed time without mutating simulationDateMs or lastFrameMs
    const shared = engine.getSharedState();
    expect(shared.time).toEqual({ kind: 'fixed', atMs: t0 + 120_000, scale: 60, playing: true });
    expect(fields.simulationDateMs).toBe(t0);
    expect(fields.lastFrameMs).toBe(1000);

    // Reverse time scale
    fields.timeScale = -60;
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0 - 120_000);
    expect(fields.simulationDateMs).toBe(t0);

    // Clamping at SETTING_LIMITS bounds
    fields.simulationDateMs = SETTING_LIMITS.latestTimeMs - 1000;
    fields.timeScale = 60;
    expect(engine.observe().telemetry.simulationDateMs).toBe(SETTING_LIMITS.latestTimeMs);

    fields.simulationDateMs = SETTING_LIMITS.earliestTimeMs + 1000;
    fields.timeScale = -60;
    expect(engine.observe().telemetry.simulationDateMs).toBe(SETTING_LIMITS.earliestTimeMs);

    // Paused stays pinned at exact simulationDateMs
    fields.simulationDateMs = t0;
    fields.isPlaying = false;
    fields.timeScale = 60;
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0);

    // lastFrameMs === 0 (fake timer baseline) advances normally when playing
    fields.isPlaying = true;
    fields.lastFrameMs = 0;
    perfNowSpy.mockReturnValue(500);
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0 + 30_000);

    // rAF skew (nowPerfMs < lastFrameMs) clamps delta to 0
    fields.lastFrameMs = 5000;
    perfNowSpy.mockReturnValue(4000);
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0);

    dateNowSpy.mockRestore();
    perfNowSpy.mockRestore();
  });

  it('keeps lastFrameMs monotonic across skewed rAF timestamps without phantom time or double-counting', () => {
    let queuedTick: ((nowMs: number) => void) | null = null;
    let nextRafId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: (nowMs: number) => void) => {
      queuedTick = cb;
      return nextRafId++;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    const t0 = Date.parse('2026-03-20T12:00:00.000Z');
    const t1 = Date.parse('2026-06-01T00:00:00.000Z');
    let perfNow = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => perfNow);

    // Scenario A: setSimulationDate(t1) at perf=1020 followed by queued rAF tick(1016) at 100000x
    const first = createHeadlessEngine({
      simulationDateMs: t0,
      isLiveUtc: false,
      isPlaying: true,
      timeScale: 100_000,
      lastFrameMs: 1000,
      rafId: null,
    });
    (first.engine as unknown as { startLoop: () => void }).startLoop();
    expect(queuedTick).not.toBeNull();

    perfNow = 1020;
    first.engine.setSimulationDate(t1);
    expect(first.fields.lastFrameMs).toBe(1020);

    queuedTick!(1016);
    expect(first.fields.lastFrameMs).toBeGreaterThanOrEqual(1020);
    expect(first.fields.simulationDateMs).toBe(t1);
    expect(first.engine.observe().telemetry.simulationDateMs).toBe(t1);

    // Scenario B: setTimeScale(60) at perf=2020 followed by tick(2015) then tick(2031) advances exact 11 * 60 ms
    perfNow = 2000;
    const second = createHeadlessEngine({
      simulationDateMs: t0,
      isLiveUtc: false,
      isPlaying: true,
      timeScale: 1,
      lastFrameMs: 2000,
      rafId: null,
    });
    queuedTick = null;
    (second.engine as unknown as { startLoop: () => void }).startLoop();
    expect(queuedTick).not.toBeNull();

    perfNow = 2020;
    second.engine.setTimeScale(60);
    const simAtSetScale = second.fields.simulationDateMs;
    expect(second.fields.lastFrameMs).toBe(2020);

    queuedTick!(2015);
    expect(second.fields.lastFrameMs).toBeGreaterThanOrEqual(2020);
    expect(second.fields.simulationDateMs).toBe(simAtSetScale);

    queuedTick!(2031);
    expect(second.fields.simulationDateMs - simAtSetScale).toBe(11 * 60);
    expect(second.fields.lastFrameMs).toBe(2031);
  });

  it('guards observe() and openSharedLink() against NaN and non-finite clock arithmetic', () => {
    const t0 = Date.parse('2026-03-20T12:00:00.000Z');
    const { engine, fields } = createHeadlessEngine({
      simulationDateMs: t0,
      isLiveUtc: true,
      isPlaying: true,
      timeScale: 1,
      lastFrameMs: 1000,
    });

    let wallNow = t0;
    let perfNow = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => wallNow);
    vi.spyOn(performance, 'now').mockImplementation(() => perfNow);

    // Live UTC with wallNowMs = NaN must fall back to finite clamped simulationDateMs
    wallNow = Number.NaN;
    const liveNanObs = engine.observe();
    expect(Number.isFinite(liveNanObs.telemetry.simulationDateMs)).toBe(true);
    expect(liveNanObs.telemetry.simulationDateMs).toBe(t0);

    // Fixed clock with timeScale = NaN
    fields.isLiveUtc = false;
    fields.timeScale = Number.NaN;
    perfNow = 2000;
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0);

    // 0 * Infinity (rawDtMs = 0, timeScale = Infinity)
    fields.timeScale = Number.POSITIVE_INFINITY;
    fields.lastFrameMs = 1000;
    perfNow = 1000;
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0);

    // Infinity * 0 (nowPerfMs - lastFrameMs = Infinity, timeScale = 0)
    fields.timeScale = 0;
    fields.lastFrameMs = -1e308;
    perfNow = 1e308;
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0);

    // Signed overflow (+Infinity / -Infinity) clamps to SETTING_LIMITS bounds
    fields.timeScale = 100_000;
    expect(engine.observe().telemetry.simulationDateMs).toBe(SETTING_LIMITS.latestTimeMs);
    fields.timeScale = -100_000;
    expect(engine.observe().telemetry.simulationDateMs).toBe(SETTING_LIMITS.earliestTimeMs);

    // openSharedLink() with NaN time/scale must not throw or poison clock state
    fields.simulationDateMs = t0;
    fields.timeScale = 1;
    fields.lastFrameMs = 1000;
    perfNow = 1000;
    wallNow = t0;

    const makeBadLink = (atMs: number, scale: number): ParsedLink => ({
      state: {
        view: { lat: 0, lon: 0, altKm: 12000 },
        layers: { ...DEFAULT_LAYERS },
        time: { kind: 'fixed', atMs, scale, playing: true },
        selection: { kind: 'none' },
      },
      problems: [],
    });

    expect(() => engine.openSharedLink(makeBadLink(Number.NaN, Number.NaN))).not.toThrow();
    expect(fields.simulationDateMs).toBe(t0);
    expect(fields.timeScale).toBe(1);
    expect(engine.observe().telemetry.simulationDateMs).toBe(t0);

    expect(() => engine.openSharedLink(makeBadLink(Number.POSITIVE_INFINITY, 60))).not.toThrow();
    expect(() => engine.openSharedLink(makeBadLink(t0, Number.NEGATIVE_INFINITY))).not.toThrow();
    expect(fields.simulationDateMs).toBe(t0);
    expect(fields.timeScale).toBe(1);
  });

  it('watchSatellitePass clears satellite follow mode so selection rules hold', () => {
    const { engine, fields } = createHeadlessEngine();
    fields.selection = { kind: 'satellite', noradId: 25544, following: true };
    fields.cameraController.following = true;
    fields.satelliteSystem.setSelected(25544);

    const before = engine.observe();
    expect(brokenRules(observeSelection(before.layers, before.telemetry, before.scene))).toEqual([]);

    engine.watchSatellitePass(Date.parse('2026-03-20T18:00:00Z'), 48.8566, 2.3522, 60);

    const after = engine.observe();
    expect(brokenRules(observeSelection(after.layers, after.telemetry, after.scene))).toEqual([]);
    expect(after.telemetry.followingSatelliteId).toBeNull();
    expect(after.scene.following).toBe(false);
    expect(after.telemetry.selectedSatelliteId).toBe(25544);
  });
});
