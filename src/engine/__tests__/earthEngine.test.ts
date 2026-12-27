import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EarthEngine } from '@/engine/EarthEngine';
import { NOT_LOADED } from '@/engine/eventFeeds';
import { NO_SELECTION, type Selection, type SelectionView } from '@/engine/selection';
import { brokenRules, observeSelection } from '@/engine/selectionRules';
import { DEFAULT_LAYERS, SETTING_LIMITS } from '@/engine/settings';

interface MockEngineFields {
  renderer: null;
  camera: THREE.PerspectiveCamera;
  placeFraming: { moving: boolean };
  eclipticTiltGroup: THREE.Group;
  earthSpinGroup: THREE.Group;
  sunLight: THREE.DirectionalLight;
  textures: { sampleElevationMeters: () => { elevationM: number; isOcean: boolean } } | null;
  layers: typeof DEFAULT_LAYERS;
  simulationDateMs: number;
  isLiveUtc: boolean;
  isPlaying: boolean;
  timeScale: number;
  lastFrameMs: number;
  currentFps: number;
  rafId: number | null;
  frameTimerId: number | null;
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
  };
  satelliteSystem: {
    getSelected: () => number | null;
    setSelected: (id: number | null) => void;
    getTelemetryList: () => never[];
  };
  landmarkLayer: {
    getPin: () => { lat: number; lon: number } | null;
    setPin: (lat: number, lon: number) => void;
    clearPin: () => void;
  };
  measurementLayer: null;
  planetaryEventsLayer: {
    getVisibility: () => { earthquakes: boolean; naturalEvents: boolean; wildfires: boolean };
    setVisibility: (v: { earthquakes: boolean; naturalEvents: boolean; wildfires: boolean }) => void;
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
  invSpinQuat: THREE.Quaternion;
  onTelemetry: () => void;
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
  };

  const satelliteSystem: MockEngineFields['satelliteSystem'] = {
    getSelected: () => selectedSat,
    setSelected: (id) => {
      selectedSat = id;
    },
    getTelemetryList: () => [],
  };

  const landmarkLayer: MockEngineFields['landmarkLayer'] = {
    getPin: () => pin,
    setPin: (lat, lon) => {
      pin = { lat, lon };
    },
    clearPin: () => {
      pin = null;
    },
  };

  const planetaryEventsLayer: MockEngineFields['planetaryEventsLayer'] = {
    getVisibility: () => ({ ...eventVisibility }),
    setVisibility: (v) => {
      eventVisibility = { ...v };
    },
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
    camera,
    placeFraming: { moving: false },
    eclipticTiltGroup,
    earthSpinGroup,
    sunLight: new THREE.DirectionalLight(),
    textures: { sampleElevationMeters: () => ({ elevationM: 0, isOcean: false }) },
    layers,
    simulationDateMs: Date.parse('2026-03-20T12:00:00Z'),
    isLiveUtc: true,
    isPlaying: true,
    timeScale: 1,
    lastFrameMs: 1000,
    currentFps: 60,
    rafId: 1,
    frameTimerId: null,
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
    invSpinQuat: new THREE.Quaternion(),
    onTelemetry: () => undefined,
    ...overrides,
  };

  const engine = Object.create(EarthEngine.prototype) as EarthEngine;
  Object.assign(engine, fields);
  return { engine, fields: engine as unknown as MockEngineFields };
}

describe('EarthEngine clock observation and pass-watch selection invariants', () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
