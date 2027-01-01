import * as THREE from 'three';
import {
  computeAstronomyState,
  computeSurfaceSolarInfo,
  findNextCentralSolarEclipse,
  type AstronomyState,
  type SolarEclipseInfo,
} from './AstronomySystem';
import { AuroraLayer } from './AuroraLayer';
import { captureViewState, resolveViewState, type CameraViewState } from './viewState';
import { CameraController, earthMoonFrame, orbitalDistance, PlaceFraming, type CameraMotion } from './CameraController';
import type { CountryBorders } from './CountryBorders';
import { LandmarkLayer } from './LandmarkLayer';
import {
  EARTH_OBLIQUITY_RAD,
  EARTH_RADIUS_KM,
  formatCoordDMS,
  latLonToVector3,
} from './math/geo';
import { intersectDisplacedEarth } from './math/terrainRaycast';
import { MeasurementLayer } from './MeasurementLayer';
import { MoonSystem } from './MoonSystem';
import { PlanetaryEventsLayer } from './PlanetaryEventsLayer';
import { withListedHeights } from './elevationProfile';
import { PostProcessingPipeline } from './PostProcessing';
import { SatelliteSystem } from './SatelliteSystem';
import type { SatellitePassSource } from './satellitePasses';
import { DEFAULT_LAYERS, SETTING_LIMITS } from './settings';
import {
  followedSatellite,
  isMeasuring,
  NO_SELECTION,
  reduceSelection,
  selectedEvent,
  selectedSatellite,
  selectionPin,
  syncSelectionView,
  type Selection,
  type SelectionAction,
  type SelectionView,
} from './selection';
import { finishSync, itemsToShow, NOT_LOADED, startSync } from './eventFeeds';
import { planSelection, shareSelection, type ParsedLink, type SharedSelection, type SharedState } from './shareLink';
import type { SceneReadout } from './selectionRules';
import { Starfield } from './Starfield';
import { SunSystem } from './SunSystem';
import { textureOptions } from './textureQuality';
import { loadPlanetaryTextures, type PlanetaryTextures } from './TextureLoader';

import earthVert from './shaders/earth.vert.glsl?raw';
import earthFrag from './shaders/earth.frag.glsl?raw';
import cloudsVert from './shaders/clouds.vert.glsl?raw';
import cloudsFrag from './shaders/clouds.frag.glsl?raw';
import atmosphereVert from './shaders/atmosphere.vert.glsl?raw';
import atmosphereFrag from './shaders/atmosphere.frag.glsl?raw';

import { findNearestLocation, getLocationById } from '@/data/locations';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { fetchLiveSatelliteClouds } from '@/services/liveCloudService';
import { fetchLivePlanetaryEvents } from '@/services/planetaryEventsService';
import {
  createOvationDataTexture,
  fetchLiveSpaceWeather,
  findNightsideNorthAuroraTarget,
  sampleOvationProbability,
  type ParsedOvationGrid,
} from '@/services/spaceWeatherService';
import { fetchLiveOrbits } from '@/services/orbitService';
import type {
  CameraPresetId,
  EventFeed,
  GeoLocation,
  LayerSettings,
  LiveEarthquake,
  LiveFeedStatus,
  LiveNaturalEvent,
  LoadProgress,
  MeasurementEndpoint,
  PlanetaryEventSelection,
  SurfaceInspection,
  TelemetrySnapshot,
} from '@/types/terra';

/** What the engine shows now. Reading it changes nothing. The debug hook checks rules against it. */
export interface EngineObservation {
  /** Textures are loaded and frames are being drawn. */
  readonly ready: boolean;
  readonly telemetry: TelemetrySnapshot;
  readonly layers: LayerSettings;
  readonly camera: {
    readonly view: CameraViewState;
    /** Distance from Earth's center in Earth radii. Under 1, the camera is inside the planet. */
    readonly distance: number;
    readonly motion: CameraMotion;
    /** The view is still gliding to clear the place card. */
    readonly framing: boolean;
  };
  readonly scene: SceneReadout;
  /**
   * Share links: how many this page has opened (0 when it was given none, or ignored one without
   * a view), whether the last one's selection is still waiting to be shown, and what it could not show.
   */
  readonly link: { readonly opened: number; readonly restoring: boolean; readonly problems: readonly string[] };
}

/**
 * Whether an action is a person choosing what to select. It replaces a share link's selection
 * that is still waiting for its feed, so a late feed cannot undo the person's choice.
 */
const CHOOSES_SELECTION: Readonly<Record<SelectionAction['type'], boolean>> = {
  inspect: true,
  selectEvent: true,
  selectSatellite: true,
  toggleFollow: true,
  dropMeasurementPoint: true,
  startMeasurement: true,
  clearMeasurement: true,
  clear: true,
  zoomCloser: true,
  cameraFlight: false,
  setLayers: false,
  eventsRefreshed: false,
};

const CLOUD_RADIUS = 1.0085;
const ATMO_RADIUS = 1.055;
const SEA_LEVEL_NORM = 143 / 255;
const SPACE_WEATHER_REFRESH_MS = 15 * 60 * 1000;
const LIVE_CLOUDS_REFRESH_MS = 60 * 60 * 1000;
const PLANETARY_EVENTS_REFRESH_MS = 10 * 60 * 1000;
const TLE_REFRESH_MS = 6 * 60 * 60 * 1000;
const TLE_RETRY_MS = 15 * 60 * 1000;
const SHADER_TIME_PERIOD_SEC = 3600;
const MIN_SIM_DATE_MS = SETTING_LIMITS.earliestTimeMs;
const MAX_SIM_DATE_MS = SETTING_LIMITS.latestTimeMs;

export class EarthEngine {
  private readonly container: HTMLElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly placeFraming: PlaceFraming;
  private readonly reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  private cameraController: CameraController | null = null;
  private postProcessing: PostProcessingPipeline | null = null;

  private readonly eclipticTiltGroup = new THREE.Group();
  private readonly earthSpinGroup = new THREE.Group();
  private readonly sunLight: THREE.DirectionalLight;

  private textures: PlanetaryTextures | null = null;
  private liveCloudTexture: THREE.Texture | null = null;
  private earthMesh: THREE.Mesh | null = null;
  private earthMaterial: THREE.ShaderMaterial | null = null;
  private cloudMesh: THREE.Mesh | null = null;
  private cloudMaterial: THREE.ShaderMaterial | null = null;
  private atmosphereMesh: THREE.Mesh | null = null;
  private atmosphereMaterial: THREE.ShaderMaterial | null = null;
  private auroraLayer: AuroraLayer | null = null;
  private landmarkLayer: LandmarkLayer | null = null;
  private countryBorders: CountryBorders | null = null;
  private loadingBorders = false;
  private readonly onBorderError?: () => void;
  private planetaryEventsLayer: PlanetaryEventsLayer | null = null;
  private measurementLayer: MeasurementLayer | null = null;
  private satelliteSystem: SatelliteSystem | null = null;
  private starfield: Starfield | null = null;
  private sunSystem: SunSystem | null = null;
  private moonSystem: MoonSystem | null = null;

  private layers: LayerSettings = { ...DEFAULT_LAYERS };
  private simulationDateMs = Date.now();
  private isLiveUtc = true;
  private isPlaying = true;
  private timeScale = 1;
  private cloudOffset = 0;

  private selection: Selection = NO_SELECTION;
  /** Everything in the scene that shows the selection. Only syncSelectionView calls it. */
  private readonly selectionView: SelectionView = {
    setFollowMode: (active) => this.cameraController?.setFollowMode(active),
    setSelectedSatellite: (noradId) => this.satelliteSystem?.setSelected(noradId),
    setPin: (pin) => (pin ? this.landmarkLayer?.setPin(pin.lat, pin.lon) : this.landmarkLayer?.clearPin()),
    setMeasurement: (points) => {
      if (points.length === 0) {
        this.measurementLayer?.clear();
        return;
      }
      this.measurementLayer?.setStart(points[0]);
      if (points.length === 2) this.measurementLayer?.setEnd(points[1]);
    },
    setEventLayers: ({ earthquakes, naturalEvents, wildfires }) =>
      this.planetaryEventsLayer?.setVisibility({ earthquakes, naturalEvents, wildfires }),
  };
  private earthquakes: EventFeed<LiveEarthquake> = NOT_LOADED;
  private naturalEvents: EventFeed<LiveNaturalEvent> = NOT_LOADED;
  private pendingInitialView: CameraViewState | null = null;

  private tleSyncStatus: LiveFeedStatus = 'syncing';
  private cloudSyncStatus: LiveFeedStatus = 'syncing';
  private cloudSourceLabel = 'NASA mosaic';
  private liveCloudSourceLabel = 'EUMETSAT (3h)';
  private auroraSyncStatus: LiveFeedStatus = 'syncing';
  private ovationGrid: ParsedOvationGrid | null = null;
  private kpIndex: number | null = null;
  private geomagneticScale = 'Syncing';
  private auroraMaxProb: number | null = null;
  private auroraObservationIso: string | null = null;

  private readonly isSoftwareRenderer: boolean = false;
  private contextLost = false;
  private consecutiveTickErrors = 0;

  private tleSyncGen = 0;
  private cloudSyncGen = 0;
  private spaceWeatherSyncGen = 0;
  private eventsSyncGen = 0;

  private rafId: number | null = null;
  private frameTimerId: number | null = null;
  private bootSyncTimerId: number | null = null;
  private tleTimerId: number | null = null;
  private spaceWeatherTimerId: number | null = null;
  private liveCloudTimerId: number | null = null;
  private planetaryEventsTimerId: number | null = null;
  private disposed = false;
  private lastFrameMs = performance.now();
  private elapsedSec = 0;
  private fpsSamples = 0;
  private fpsWindowStart = performance.now();
  private currentFps = 60;
  private lastTelemetryEmitMs = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly activePointers = new Set<number>();
  private clickPointerId: number | null = null;
  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerExceededDrag = false;

  private readonly tmpSunWorld = new THREE.Vector3();
  private readonly tmpSunLocal = new THREE.Vector3();
  private readonly tmpMoonPosWorld = new THREE.Vector3();
  private readonly tmpSatWorld = new THREE.Vector3();
  private readonly tmpRayOriginLocal = new THREE.Vector3();
  private readonly tmpRayDirLocal = new THREE.Vector3();
  private readonly tmpCamLocal = new THREE.Vector3();
  private readonly tmpMarkerNormal = new THREE.Vector3();
  private readonly tmpToCam = new THREE.Vector3();
  private readonly invEarthWorldMatrix = new THREE.Matrix4();
  private readonly invSpinQuat = new THREE.Quaternion();

  private resizeObserver: ResizeObserver | null = null;
  private readonly onTelemetry: (snapshot: TelemetrySnapshot) => void;
  private readonly onProgress: (progress: LoadProgress) => void;
  private readonly onLinkOpened?: (problems: readonly string[]) => void;
  /** A share link's selection, until the scene and its feed can show it. See openSharedLink. */
  private pendingLinkSelection: SharedSelection | null = null;
  private linkProblems: readonly string[] = [];
  private linksOpened = 0;
  /** The link is resolved, and onLinkOpened has not run yet. The frame loop runs it once the view has arrived. */
  private linkAnnouncementPending = false;

  private static detectSoftwareRenderer(renderer: THREE.WebGLRenderer): boolean {
    try {
      const gl = renderer.getContext();
      const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
      const gpuName = debugExt
        ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) ?? '')
        : String(gl.getParameter(gl.RENDERER) ?? '');
      return /swiftshader|llvmpipe|software|softpipe|mesa offscreen|microsoft basic render/i.test(
        gpuName,
      );
    } catch {
      return false;
    }
  }

  constructor(
    container: HTMLElement,
    callbacks: {
      onTelemetry: (snapshot: TelemetrySnapshot) => void;
      onProgress: (progress: LoadProgress) => void;
      onBorderError?: () => void;
      /**
       * A share link has been shown, as much of it as could be, and its camera has arrived.
       * Each problem is a part it could not show.
       */
      onLinkOpened?: (problems: readonly string[]) => void;
    },
  ) {
    this.container = container;
    this.onTelemetry = callbacks.onTelemetry;
    this.onProgress = callbacks.onProgress;
    this.onBorderError = callbacks.onBorderError;
    this.onLinkOpened = callbacks.onLinkOpened;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.scene.background = new THREE.Color('#020408');
    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.015, 420);
    this.camera.position.set(0, 0.65, 3.15);
    this.placeFraming = new PlaceFraming(this.camera);

    // Unified celestial hierarchy: Ecliptic root -> 23.44° tilted EQJ inertial -> Earth sidereal spin
    this.eclipticTiltGroup.rotation.x = -EARTH_OBLIQUITY_RAD;
    this.scene.add(this.eclipticTiltGroup);
    this.eclipticTiltGroup.add(this.earthSpinGroup);

    // Light for miniature 3D satellite models
    this.sunLight = new THREE.DirectionalLight('#fff8ed', 2.4);
    this.eclipticTiltGroup.add(this.sunLight);
    this.scene.add(new THREE.AmbientLight('#38527a', 0.35));

    try {
      // Rendering targets EffectComposer's multisampled HDR render target, so default-framebuffer
      // antialias is disabled to save VRAM and software rasterizer bandwidth.
      const renderer = new THREE.WebGLRenderer({
        antialias: false,
        powerPreference: 'high-performance',
        alpha: false,
      });
      this.renderer = renderer;
      this.isSoftwareRenderer = EarthEngine.detectSoftwareRenderer(renderer);
      const pr = this.isSoftwareRenderer ? 0.75 : Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(pr);
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      container.appendChild(renderer.domElement);

      this.cameraController = new CameraController(this.camera, renderer.domElement);
      this.postProcessing = new PostProcessingPipeline(
        renderer,
        this.scene,
        this.camera,
        width,
        height,
        !this.isSoftwareRenderer,
      );

      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(container);

      const canvas = renderer.domElement;
      canvas.addEventListener('pointerdown', this.handlePointerDown);
      canvas.addEventListener('pointermove', this.handlePointerMove);
      canvas.addEventListener('pointerup', this.handlePointerUp);
      canvas.addEventListener('pointercancel', this.handlePointerCancel);
      canvas.addEventListener('webglcontextlost', this.handleContextLost);
      canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);

      void this.init();
    } catch (err) {
      this.cleanupPartialInit();
      this.onProgress({
        loaded: 0,
        total: 9,
        percent: 0,
        currentAsset: 'WebGL2 initialization failed',
        ready: false,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to initialize WebGL2 Earth engine on this device.',
      });
    }
  }

  private cleanupPartialInit(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.cameraController?.dispose();
    this.cameraController = null;
    this.postProcessing?.dispose();
    this.postProcessing = null;
    if (this.renderer) {
      try {
        this.renderer.forceContextLoss();
      } catch {
        // Ignore context loss errors during partial cleanup
      }
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }
  }

  private async init(): Promise<void> {
    if (!this.renderer) return;
    try {
      const textures = await loadPlanetaryTextures(
        this.renderer,
        (p) => {
          if (!this.disposed) this.onProgress(p);
        },
        textureOptions(this.isSoftwareRenderer, window.matchMedia('(pointer: coarse)').matches),
      );
      if (this.disposed) {
        this.disposeTextures(textures);
        return;
      }
      // Once, here, so that a place's card and the routes that touch it read the same height.
      textures.sampleElevationMeters = withListedHeights(textures.sampleElevationMeters);
      this.textures = textures;
      this.buildSceneObjects(textures);
      this.frameInitialOrbitalView();
      this.showPendingLinkSelection();
      if (!this.contextLost) {
        this.startLoop();
      }

      // Launch background live feeds right after Frame 1 WebGL shader compilation completes
      // so initial GPU compilation never eats into network timeout budgets.
      this.bootSyncTimerId = window.setTimeout(() => {
        this.bootSyncTimerId = null;
        if (this.disposed) return;
        void this.syncLiveOrbits();
        void this.syncLiveClouds();
        void this.syncLiveSpaceWeather();
        void this.syncLivePlanetaryEvents();
      }, 250);

      this.spaceWeatherTimerId = window.setInterval(() => {
        if (!this.disposed) void this.syncLiveSpaceWeather();
      }, SPACE_WEATHER_REFRESH_MS);
      this.liveCloudTimerId = window.setInterval(() => {
        if (!this.disposed) void this.syncLiveClouds();
      }, LIVE_CLOUDS_REFRESH_MS);
      this.planetaryEventsTimerId = window.setInterval(() => {
        if (!this.disposed) void this.syncLivePlanetaryEvents();
      }, PLANETARY_EVENTS_REFRESH_MS);
    } catch (err) {
      if (!this.disposed) {
        this.onProgress({
          loaded: 0,
          total: 9,
          percent: 0,
          currentAsset: 'Error loading textures',
          ready: false,
          error: err instanceof Error ? err.message : 'Unable to initialize WebGL2 Earth engine.',
        });
      }
    }
  }

  private buildSceneObjects(textures: PlanetaryTextures): void {
    // 1. Starfield & Milky Way skybox
    this.starfield = new Starfield(textures.stars);
    this.eclipticTiltGroup.add(this.starfield.group);

    // 2. Volumetric Sun & coronal flare
    this.sunSystem = new SunSystem();
    this.eclipticTiltGroup.add(this.sunSystem.group);

    // 3. NASA LRO/LOLA Moon
    this.moonSystem = new MoonSystem(textures.moonAlbedo, textures.moonNormal);
    this.eclipticTiltGroup.add(this.moonSystem.mesh);

    // 4. High-density displaced Earth surface sphere (192x96 on hardware GPUs, 96x48 on software)
    const earthSegW = this.isSoftwareRenderer ? 96 : 192;
    const earthSegH = this.isSoftwareRenderer ? 48 : 96;
    const earthGeo = new THREE.SphereGeometry(1.0, earthSegW, earthSegH);
    this.earthMaterial = new THREE.ShaderMaterial({
      vertexShader: earthVert,
      fragmentShader: earthFrag,
      uniforms: {
        uDayMap: { value: textures.day },
        uNightMap: { value: textures.night },
        uNormalMap: { value: textures.normal },
        uSpecularMap: { value: textures.specular },
        uCloudsMap: { value: textures.clouds },
        uElevationMap: { value: textures.elevation },
        uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
        uSunDirLocal: { value: new THREE.Vector3(1, 0, 0) },
        uMoonPosWorld: { value: new THREE.Vector3(60, 0, 0) },
        uInvSunDistEr: { value: EARTH_RADIUS_KM / 149_597_870.7 },
        uSunAngularRadiusRad: { value: 0.00465 },
        uMoonEclipseActive: { value: 0 },
        uTime: { value: 0 },
        uCloudOffset: { value: 0 },
        uCloudRadius: { value: CLOUD_RADIUS },
        uCloudsEnabled: { value: 1 },
        uCloudShadowsEnabled: { value: 1 },
        uIsLiveClouds: { value: 0 },
        uCityLightsEnabled: { value: 1 },
        uGrid: { value: 0 },
        uAtmosphereEnabled: { value: 1 },
        uTerrainRelief: { value: 1 },
        uDisplacementScale: { value: this.layers.displacementScale },
        uSeaLevel: { value: SEA_LEVEL_NORM },
      },
    });
    this.earthMesh = new THREE.Mesh(earthGeo, this.earthMaterial);
    this.earthMesh.name = 'EarthSurface';
    this.earthSpinGroup.add(this.earthMesh);

    // 5. Concentric animated cloud deck (hot-swaps between 8K NASA mosaic & live EUMETSAT 3h feed)
    const cloudGeo = new THREE.SphereGeometry(
      CLOUD_RADIUS,
      this.isSoftwareRenderer ? 64 : 128,
      this.isSoftwareRenderer ? 32 : 64,
    );
    this.cloudMaterial = new THREE.ShaderMaterial({
      vertexShader: cloudsVert,
      fragmentShader: cloudsFrag,
      uniforms: {
        uCloudsMap: { value: textures.clouds },
        uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
        uSunDirLocal: { value: new THREE.Vector3(1, 0, 0) },
        uMoonPosWorld: { value: new THREE.Vector3(60, 0, 0) },
        uInvSunDistEr: { value: EARTH_RADIUS_KM / 149_597_870.7 },
        uSunAngularRadiusRad: { value: 0.00465 },
        uMoonEclipseActive: { value: 0 },
        uCloudOffset: { value: 0 },
        uTime: { value: 0 },
        uAtmosphereEnabled: { value: 1 },
        uIsLiveClouds: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
    });
    this.cloudMesh = new THREE.Mesh(cloudGeo, this.cloudMaterial);
    this.cloudMesh.renderOrder = 2;
    this.earthSpinGroup.add(this.cloudMesh);

    // 6. Physically-based Rayleigh + Mie atmospheric scattering shell
    const atmoGeo = new THREE.SphereGeometry(
      ATMO_RADIUS,
      this.isSoftwareRenderer ? 48 : 96,
      this.isSoftwareRenderer ? 32 : 64,
    );
    this.atmosphereMaterial = new THREE.ShaderMaterial({
      vertexShader: atmosphereVert,
      fragmentShader: atmosphereFrag,
      uniforms: {
        uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
        uEarthCenter: { value: new THREE.Vector3(0, 0, 0) },
        uPlanetRadius: { value: 0.9985 },
        uAtmoRadius: { value: ATMO_RADIUS },
        uIntensity: { value: 1.0 },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.atmosphereMesh = new THREE.Mesh(atmoGeo, this.atmosphereMaterial);
    this.atmosphereMesh.renderOrder = 4;
    this.scene.add(this.atmosphereMesh);

    // 7. Live NOAA SWPC OVATION volumetric polar auroras + animated geomagnetic curtains
    this.auroraLayer = new AuroraLayer(this.isSoftwareRenderer);
    this.earthSpinGroup.add(this.auroraLayer.group);

    // 8. Curated landmarks & interactive target reticle (anchored above displaced terrain)
    this.landmarkLayer = new LandmarkLayer();
    this.landmarkLayer.syncTerrainRelief(
      this.layers.terrainRelief,
      this.layers.displacementScale,
      textures.sampleShapedLandHeight,
    );
    this.earthSpinGroup.add(this.landmarkLayer.group);
    this.syncCountryBorders();

    // 9. Live Planetary Events (USGS Earthquakes & NASA EONET natural events)
    this.planetaryEventsLayer = new PlanetaryEventsLayer();
    this.planetaryEventsLayer.syncTerrainRelief(
      this.layers.terrainRelief,
      this.layers.displacementScale,
      textures.sampleShapedLandHeight,
    );
    this.selectionView.setEventLayers(this.layers);
    this.earthSpinGroup.add(this.planetaryEventsLayer.group);

    // 10. Interactive 3D Great-Circle Measurement Arc
    this.measurementLayer = new MeasurementLayer();
    this.measurementLayer.syncTerrainRelief(
      this.layers.terrainRelief,
      this.layers.displacementScale,
      textures.sampleShapedLandHeight,
      textures.sampleElevationMeters,
    );
    this.earthSpinGroup.add(this.measurementLayer.group);

    // 11. Real-time SGP4 satellite fleet (lives in inertial EQJ frame)
    this.satelliteSystem = new SatelliteSystem();
    this.eclipticTiltGroup.add(this.satelliteSystem.group);
  }

  private frameInitialOrbitalView(): void {
    const astro = computeAstronomyState(new Date(this.simulationDateMs));
    this.applyAstronomyFrame(astro);

    if (this.pendingInitialView) {
      this.flyToView(this.pendingInitialView, true);
      this.pendingInitialView = null;
      return;
    }

    // Open on a dramatic cinematic terminator angle (~38° off subsolar meridian)
    // so the user immediately sees sunlit continents, ocean sun-glint, sunset twilight band,
    // glowing Black Marble cities, and crisp sapphire Rayleigh atmosphere limb!
    const viewLat = THREE.MathUtils.clamp(astro.subsolarLat * 0.55 + 18, -32, 36);
    const viewLon = astro.subsolarLon + 42;
    const worldDir = this.latLonToWorldDirection(viewLat, viewLon);

    // Start slightly wider and glide smoothly in for a refined entrance
    this.cameraController?.flyToOverview((aspect) => ({ direction: worldDir, distance: orbitalDistance(aspect) }), true);
  }

  private async syncLivePlanetaryEvents(): Promise<void> {
    const gen = ++this.eventsSyncGen;
    this.earthquakes = startSync(this.earthquakes);
    this.naturalEvents = startSync(this.naturalEvents);
    const bundle = await fetchLivePlanetaryEvents().catch(() => null);
    if (this.disposed || !this.planetaryEventsLayer || gen !== this.eventsSyncGen) return;

    const earthquakes = bundle?.earthquakes ?? null;
    const naturalEvents = bundle?.naturalEvents ?? null;
    this.earthquakes = finishSync(this.earthquakes, earthquakes);
    this.naturalEvents = finishSync(this.naturalEvents, naturalEvents);
    if (earthquakes !== null || naturalEvents !== null) {
      this.planetaryEventsLayer.setData(itemsToShow(this.earthquakes), itemsToShow(this.naturalEvents));
      this.dispatch({
        type: 'eventsRefreshed',
        earthquakes: itemsToShow(this.earthquakes),
        naturalEvents: itemsToShow(this.naturalEvents),
      });
    }
    this.emitTelemetryNow();
    this.showPendingLinkSelection();
  }

  private scheduleNextTleSync(delayMs: number): void {
    if (this.tleTimerId !== null) {
      window.clearTimeout(this.tleTimerId);
      this.tleTimerId = null;
    }
    if (this.disposed) return;
    this.tleTimerId = window.setTimeout(() => {
      this.tleTimerId = null;
      if (!this.disposed) void this.syncLiveOrbits();
    }, delayMs);
  }

  private async syncLiveOrbits(): Promise<void> {
    const gen = ++this.tleSyncGen;
    if (this.tleSyncStatus !== 'live') {
      this.tleSyncStatus = 'syncing';
    }
    let applied = 0;
    await fetchLiveOrbits((orbits) => {
      if (this.disposed || gen !== this.tleSyncGen) return;
      applied += this.satelliteSystem?.applyLiveOrbits(orbits) ?? 0;
    });
    if (this.disposed || gen !== this.tleSyncGen) return;
    this.tleSyncStatus = applied > 0 ? 'live' : 'cached';
    this.scheduleNextTleSync(applied === TRACKED_SATELLITES.length ? TLE_REFRESH_MS : TLE_RETRY_MS);
    this.emitTelemetryNow();
  }

  private applyActiveCloudTexture(): void {
    if (!this.textures || !this.earthMaterial || !this.cloudMaterial) return;
    const useLive = this.layers.liveClouds && this.liveCloudTexture !== null;
    const activeTex = useLive ? this.liveCloudTexture! : this.textures.clouds;

    this.earthMaterial.uniforms.uCloudsMap.value = activeTex;
    this.earthMaterial.uniforms.uIsLiveClouds.value = useLive ? 1 : 0;
    this.cloudMaterial.uniforms.uCloudsMap.value = activeTex;
    this.cloudMaterial.uniforms.uIsLiveClouds.value = useLive ? 1 : 0;
    this.cloudSourceLabel = useLive ? this.liveCloudSourceLabel : 'NASA mosaic';
  }

  private async syncLiveClouds(): Promise<void> {
    if (!this.renderer || this.contextLost) return;
    const gen = ++this.cloudSyncGen;
    if (!this.liveCloudTexture) {
      this.cloudSyncStatus = 'syncing';
    }
    try {
      const asset = await fetchLiveSatelliteClouds(
        this.renderer,
        textureOptions(this.isSoftwareRenderer, window.matchMedia('(pointer: coarse)').matches),
      );
      if (this.disposed || gen !== this.cloudSyncGen) {
        asset?.texture.dispose();
        return;
      }
      if (asset) {
        if (this.liveCloudTexture && this.liveCloudTexture !== asset.texture) {
          this.liveCloudTexture.dispose();
        }
        this.liveCloudTexture = asset.texture;
        this.liveCloudSourceLabel = asset.sourceLabel;
        this.cloudSyncStatus = 'live';
        this.applyActiveCloudTexture();
      } else {
        this.cloudSyncStatus = 'cached';
        this.applyActiveCloudTexture();
      }
    } catch {
      if (this.disposed || gen !== this.cloudSyncGen) return;
      this.cloudSyncStatus = 'cached';
      this.applyActiveCloudTexture();
    }
    this.emitTelemetryNow();
  }

  private async syncLiveSpaceWeather(): Promise<void> {
    const gen = ++this.spaceWeatherSyncGen;
    if (!this.ovationGrid) {
      this.auroraSyncStatus = 'syncing';
    }
    try {
      const data = await fetchLiveSpaceWeather();
      if (this.disposed || !this.auroraLayer || gen !== this.spaceWeatherSyncGen) return;

      if (data?.kp) {
        this.kpIndex = data.kp.kpIndex;
        this.geomagneticScale = data.kp.scale.label;
      }

      if (data?.ovation) {
        this.ovationGrid = data.ovation;
        this.auroraMaxProb = data.ovation.maxProb;
        this.auroraObservationIso = data.ovation.observationTimeIso;
        const ovationTex = createOvationDataTexture(data.ovation.rgba);
        this.auroraLayer.setLiveOvationTexture(ovationTex);
        this.auroraSyncStatus = 'live';
        if (!data.kp && this.kpIndex === null) {
          this.geomagneticScale = 'OVATION Live';
        }
      } else {
        this.auroraSyncStatus = 'cached';
        if (!this.ovationGrid && this.kpIndex === null) {
          this.geomagneticScale = 'Procedural';
        }
      }
    } catch {
      if (this.disposed || gen !== this.spaceWeatherSyncGen) return;
      this.auroraSyncStatus = 'cached';
      if (!this.ovationGrid && this.kpIndex === null) {
        this.geomagneticScale = 'Procedural';
      }
    }

    this.emitTelemetryNow();
  }

  private latLonToWorldDirection(latDeg: number, lonDeg: number): THREE.Vector3 {
    const local = latLonToVector3(latDeg, lonDeg, 1.0);
    this.eclipticTiltGroup.updateMatrixWorld(true);
    return local.applyQuaternion(this.earthSpinGroup.getWorldQuaternion(new THREE.Quaternion())).normalize();
  }

  private applyAstronomyFrame(astro: AstronomyState): void {
    this.eclipticTiltGroup.rotation.x = this.layers.eclipticTilt ? -EARTH_OBLIQUITY_RAD : 0;
    this.earthSpinGroup.rotation.y = astro.gmstRad;
    this.eclipticTiltGroup.updateMatrixWorld(true);

    // Transform Sun direction from EQJ inertial into World space and Earth-fixed local space
    this.tmpSunWorld
      .copy(astro.sunDirectionEq)
      .applyQuaternion(this.eclipticTiltGroup.quaternion)
      .normalize();

    // True physical Moon position in Earth radii (world space) for accurate umbra/penumbra cones
    this.tmpMoonPosWorld
      .copy(astro.moonDirectionEq)
      .multiplyScalar(astro.moonDistanceKm / EARTH_RADIUS_KM)
      .applyQuaternion(this.eclipticTiltGroup.quaternion);

    this.invSpinQuat.copy(this.earthSpinGroup.quaternion).invert();
    this.tmpSunLocal.copy(astro.sunDirectionEq).applyQuaternion(this.invSpinQuat).normalize();

    this.sunLight.position.copy(astro.sunDirectionEq).multiplyScalar(15);
  }

  /** Pure read-only projection of the current simulation clock at `nowPerfMs` / `wallNowMs`. */
  private currentSimulationDateMs(
    nowPerfMs = performance.now(),
    wallNowMs = Date.now(),
  ): number {
    const baseMs = Number.isFinite(this.simulationDateMs)
      ? THREE.MathUtils.clamp(this.simulationDateMs, MIN_SIM_DATE_MS, MAX_SIM_DATE_MS)
      : MIN_SIM_DATE_MS;
    if (!this.isPlaying) {
      return baseMs;
    }
    if (this.isLiveUtc) {
      if (!Number.isFinite(wallNowMs)) {
        return baseMs;
      }
      return THREE.MathUtils.clamp(wallNowMs, MIN_SIM_DATE_MS, MAX_SIM_DATE_MS);
    }
    const rawDtMs =
      Number.isFinite(nowPerfMs) && Number.isFinite(this.lastFrameMs)
        ? Math.max(0, nowPerfMs - this.lastFrameMs)
        : 0;
    const safeScale = Number.isFinite(this.timeScale) ? this.timeScale : 0;
    const deltaMs = rawDtMs === 0 || safeScale === 0 ? 0 : rawDtMs * safeScale;
    const projected = baseMs + deltaMs;
    if (!Number.isFinite(projected)) {
      if (projected > 0) return MAX_SIM_DATE_MS;
      if (projected < 0) return MIN_SIM_DATE_MS;
      return baseMs;
    }
    return THREE.MathUtils.clamp(projected, MIN_SIM_DATE_MS, MAX_SIM_DATE_MS);
  }

  private advanceLastFrameMs(nowMs: number): void {
    if (!Number.isFinite(nowMs)) return;
    this.lastFrameMs = Number.isFinite(this.lastFrameMs)
      ? Math.max(this.lastFrameMs, nowMs)
      : nowMs;
  }

  private settleSimulationClock(): void {
    const nowMs = performance.now();
    this.simulationDateMs = this.currentSimulationDateMs(nowMs);
    this.advanceLastFrameMs(nowMs);
  }

  private syncSceneUniforms(simDate: Date, astro: AstronomyState, shaderTime: number): void {
    const usingLiveClouds = this.layers.liveClouds && this.liveCloudTexture !== null;
    const effectiveDisp = this.layers.terrainRelief ? this.layers.displacementScale : 0;
    const dynamicCloudRadius = Math.max(CLOUD_RADIUS, 1.0055 + effectiveDisp);
    // Activate lunar shadow cone math only when Moon is visible and within ~5.7° of the Sun
    const eclipseActive =
      this.layers.moon && astro.moonDirectionEq.dot(astro.sunDirectionEq) > 0.995 ? 1 : 0;
    const invSunDistEr = EARTH_RADIUS_KM / astro.sunDistanceKm;

    if (this.earthMaterial) {
      const u = this.earthMaterial.uniforms;
      u.uSunDirWorld.value.copy(this.tmpSunWorld);
      u.uSunDirLocal.value.copy(this.tmpSunLocal);
      u.uMoonPosWorld.value.copy(this.tmpMoonPosWorld);
      u.uInvSunDistEr.value = invSunDistEr;
      u.uSunAngularRadiusRad.value = astro.sunAngularRadiusRad;
      u.uMoonEclipseActive.value = eclipseActive;
      u.uTime.value = shaderTime;
      u.uCloudOffset.value = this.cloudOffset;
      u.uCloudRadius.value = dynamicCloudRadius;
      u.uCloudsEnabled.value = this.layers.clouds ? 1 : 0;
      u.uCloudShadowsEnabled.value = this.layers.clouds && this.layers.cloudShadows ? 1 : 0;
      u.uIsLiveClouds.value = usingLiveClouds ? 1 : 0;
      u.uCityLightsEnabled.value = this.layers.cityLights ? 1 : 0;
      u.uGrid.value = this.layers.graticule ? 1 : 0;
      u.uAtmosphereEnabled.value = this.layers.atmosphere ? 1 : 0;
      u.uTerrainRelief.value = this.layers.terrainRelief ? 1 : 0;
      u.uDisplacementScale.value = this.layers.displacementScale;
    }

    if (this.cloudMesh && this.cloudMaterial) {
      this.cloudMesh.visible = this.layers.clouds;
      if (this.layers.clouds) {
        this.cloudMesh.scale.setScalar(dynamicCloudRadius / CLOUD_RADIUS);
        const cu = this.cloudMaterial.uniforms;
        cu.uSunDirWorld.value.copy(this.tmpSunWorld);
        cu.uSunDirLocal.value.copy(this.tmpSunLocal);
        cu.uMoonPosWorld.value.copy(this.tmpMoonPosWorld);
        cu.uInvSunDistEr.value = invSunDistEr;
        cu.uSunAngularRadiusRad.value = astro.sunAngularRadiusRad;
        cu.uMoonEclipseActive.value = eclipseActive;
        cu.uCloudOffset.value = this.cloudOffset;
        cu.uTime.value = shaderTime;
        cu.uAtmosphereEnabled.value = this.layers.atmosphere ? 1 : 0;
        cu.uIsLiveClouds.value = usingLiveClouds ? 1 : 0;
      }
    }

    if (this.atmosphereMesh && this.atmosphereMaterial) {
      this.atmosphereMesh.visible = this.layers.atmosphere;
      if (this.layers.atmosphere) {
        this.atmosphereMaterial.uniforms.uSunDirWorld.value.copy(this.tmpSunWorld);
      }
    }

    this.auroraLayer?.update(
      shaderTime,
      this.tmpSunWorld,
      this.layers.auroras,
      this.layers.liveAurora,
      this.kpIndex,
    );

    this.moonSystem?.update(
      astro.moonDirectionEq,
      astro.moonDistanceKm,
      this.tmpSunWorld,
      this.layers.trueMoonScale,
      this.layers.moon,
    );

    const camDist = this.camera.position.length();
    this.satelliteSystem?.update(
      simDate,
      astro.sunDirectionEq,
      camDist,
      this.layers.satellites,
      1.006 + effectiveDisp,
    );
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.frameTimerId !== null) {
      window.clearTimeout(this.frameTimerId);
      this.frameTimerId = null;
    }
  }

  private startLoop(): void {
    this.stopLoop();
    // Rebaseline timing after asset load so Frame 1 never accumulates load-duration dt or 0 FPS
    const startNow = performance.now();
    this.advanceLastFrameMs(startNow);
    this.fpsWindowStart = startNow;
    this.fpsSamples = 0;

    const scheduleNext = (frameWorkMs: number) => {
      if (this.disposed || this.contextLost) return;
      if (this.isSoftwareRenderer || frameWorkMs > 55) {
        const delay = this.isSoftwareRenderer
          ? Math.min(140, Math.max(48, Math.round(frameWorkMs * 0.85)))
          : Math.min(90, Math.max(28, Math.round(frameWorkMs * 0.6)));
        this.frameTimerId = window.setTimeout(() => {
          this.frameTimerId = null;
          if (!this.disposed && !this.contextLost) {
            this.rafId = requestAnimationFrame(tick);
          }
        }, delay);
      } else {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    const tick = (nowMs: number) => {
      this.rafId = null;
      if (this.disposed || this.contextLost || !this.postProcessing || !this.cameraController) return;
      const workStart = performance.now();

      try {
        const rawDtMs =
          Number.isFinite(nowMs) && Number.isFinite(this.lastFrameMs)
            ? Math.max(0, nowMs - this.lastFrameMs)
            : 0;
        const dtSec = Math.min(rawDtMs / 1000, 0.12);
        // Advance simulation clock using the actual unclamped frame duration so slow GPUs stay accurate
        this.simulationDateMs = this.currentSimulationDateMs(nowMs);
        this.advanceLastFrameMs(nowMs);
        this.elapsedSec += dtSec;
        const shaderTime = this.elapsedSec % SHADER_TIME_PERIOD_SEC;

        const simDate = new Date(this.simulationDateMs);
        const astro = computeAstronomyState(simDate);
        this.applyAstronomyFrame(astro);

        // Lock live satellite storms to exact real-world geography in live UTC mode;
        // gently animate drift when viewing static 8K NASA clouds or scrubbing/time-warping.
        const usingLiveClouds = this.layers.liveClouds && this.liveCloudTexture !== null;
        const lockLiveCloudGeo = usingLiveClouds && this.isLiveUtc && this.timeScale === 1;
        if (lockLiveCloudGeo) {
          this.cloudOffset = 0;
        } else {
          const cloudSpeed =
            0.00055 * (this.isPlaying ? Math.min(Math.pow(Math.abs(this.timeScale), 0.35), 14) : 0);
          this.cloudOffset = (this.cloudOffset + (rawDtMs / 1000) * cloudSpeed) % 1.0;
        }

        this.syncSceneUniforms(simDate, astro, shaderTime);

        let followPos: THREE.Vector3 | null = null;
        const followed = followedSatellite(this.selection);
        if (followed !== null && this.satelliteSystem) {
          followPos = this.satelliteSystem.getWorldPosition(followed, this.tmpSatWorld);
        }

        this.cameraController.update(dtSec, followPos);
        this.placeFraming.update(rawDtMs / 1000);
        // The same turn the flight ends: idle() starts its quiet wait only after this update.
        this.announceOpenedLink();

        // Update Sun billboard + Earth occlusion after camera updates
        this.sunSystem?.update(astro.sunDirectionEq, this.camera, shaderTime);

        // Update Landmark markers, live planetary events, and measurement arc
        const postCamDist = this.camera.position.length();
        this.landmarkLayer?.setLandmarksVisible(this.layers.landmarks);
        this.landmarkLayer?.update(shaderTime, postCamDist);
        this.planetaryEventsLayer?.update(shaderTime, postCamDist);
        this.measurementLayer?.update(shaderTime, postCamDist);

        // Render HDR + Selective Bloom + ACES OutputPass
        this.postProcessing.render();

        // Track FPS
        this.fpsSamples++;
        if (nowMs - this.fpsWindowStart >= 500) {
          this.currentFps = Math.round((this.fpsSamples * 1000) / (nowMs - this.fpsWindowStart));
          this.fpsSamples = 0;
          this.fpsWindowStart = nowMs;
        }

        // Emit throttled UI snapshot (~10 Hz)
        if (nowMs - this.lastTelemetryEmitMs >= 100) {
          this.lastTelemetryEmitMs = nowMs;
          this.emitTelemetry(astro);
        }

        this.consecutiveTickErrors = 0;
      } catch (err) {
        this.consecutiveTickErrors++;
        console.error('[TERRA] Render frame error:', err);
        if (this.consecutiveTickErrors >= 5) {
          this.stopLoop();
          this.onProgress({
            loaded: 9,
            total: 9,
            percent: 100,
            currentAsset: 'WebGL render loop halted',
            ready: false,
            error: err instanceof Error ? err.message : 'Unexpected WebGL rendering failure.',
          });
          return;
        }
      }

      scheduleNext(performance.now() - workStart);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private refreshInspection(simDate: Date, astro: AstronomyState): SurfaceInspection | null {
    const point = this.selection;
    if (point.kind !== 'surface') return null;
    const { lat, lon, matchedLocation } = point;
    const sampled = this.textures?.sampleElevationMeters(lat, lon) ?? { elevationM: 0, isOcean: false };
    const solar = computeSurfaceSolarInfo(simDate, lat, lon, astro.subsolarLon);
    const nearestLocation = findNearestLocation(lat, lon);

    const inspection: SurfaceInspection = {
      lat,
      lon,
      latDMS: formatCoordDMS(lat, 'N', 'S'),
      lonDMS: formatCoordDMS(lon, 'E', 'W'),
      elevationM: matchedLocation?.elevationM ?? sampled.elevationM,
      // Always trust the specular water mask so below-sea-level land basins (e.g. Dead Sea) stay Land
      isOcean: sampled.isOcean,
      solarAltitudeDeg: solar.altitudeDeg,
      solarAzimuthDeg: solar.azimuthDeg,
      localSolarTime: solar.localSolarTime,
      daylightPhase: solar.daylightPhase,
      nearestLocation,
      matchedLocation,
      keepClearOfCard: point.keepClearOfCard,
      auroraProbPct: sampleOvationProbability(this.ovationGrid, lat, lon),
    };
    return inspection;
  }

  private emitTelemetry(astro: AstronomyState): void {
    this.onTelemetry(this.buildTelemetry(astro));
  }

  private buildTelemetry(
    astro: AstronomyState,
    simulationDateMs = this.simulationDateMs,
  ): TelemetrySnapshot {
    const simDate = new Date(simulationDateMs);
    const inspection = this.refreshInspection(simDate, astro);
    const camAltitudeKm = Math.max(0, (this.camera.position.length() - 1.0) * EARTH_RADIUS_KM);

    return {
      simulationDateMs,
      isLiveUtc: this.isLiveUtc,
      isPlaying: this.isPlaying,
      timeScale: this.timeScale,
      subsolarLat: astro.subsolarLat,
      subsolarLon: astro.subsolarLon,
      sunDeclinationDeg: astro.sunDeclinationDeg,
      moonPhaseFraction: astro.moonPhaseFraction,
      moonPhaseName: astro.moonPhaseName,
      moonDistanceKm: astro.moonDistanceKm,
      cameraAltitudeKm: Math.round(camAltitudeKm),
      fps: this.currentFps,
      maxTextureSize: this.renderer?.capabilities.maxTextureSize || 4096,
      satellites: this.satelliteSystem?.getTelemetryList() ?? [],
      selectedSatelliteId: selectedSatellite(this.selection),
      followingSatelliteId: followedSatellite(this.selection),
      inspection,
      selectedEvent: selectedEvent(this.selection),
      earthquakes: this.earthquakes,
      naturalEvents: this.naturalEvents,
      measurement: this.measurementLayer?.getTelemetry() ?? null,
      isMeasuring: isMeasuring(this.selection),
      tleSyncStatus: this.tleSyncStatus,
      cloudSyncStatus: this.cloudSyncStatus,
      cloudSourceLabel: this.cloudSourceLabel,
      auroraSyncStatus: this.auroraSyncStatus,
      kpIndex: this.kpIndex,
      geomagneticScale: this.geomagneticScale,
      auroraMaxProb: this.auroraMaxProb,
      auroraObservationIso: this.auroraObservationIso,
    };
  }

  private emitTelemetryNow(): void {
    const astro = computeAstronomyState(new Date(this.simulationDateMs));
    this.emitTelemetry(astro);
  }

  private handleResize(): void {
    if (!this.renderer || !this.postProcessing || this.contextLost) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const pr = this.isSoftwareRenderer ? 0.75 : Math.min(window.devicePixelRatio || 1, 2);

    const previousAspect = this.camera.aspect;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.camera.aspect !== previousAspect) this.cameraController?.refitOverview();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height);
    this.postProcessing.resize(width, height, pr);
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.stopLoop();
  };

  private handleContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.consecutiveTickErrors = 0;
    this.handleResize();
    if (this.textures) {
      this.startLoop();
    }
  };

  private handleVisibilityChange = (): void => {
    if (!document.hidden) {
      // Prevent multi-minute simulation clock jumps when returning to a backgrounded tab
      this.advanceLastFrameMs(performance.now());
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.activePointers.add(e.pointerId);
    if (this.activePointers.size > 1 || e.button !== 0) {
      // Any multi-touch gesture (e.g. pinch-zoom) invalidates click picking
      this.clickPointerId = null;
      this.pointerDownPos = null;
      this.pointerExceededDrag = true;
      return;
    }
    this.clickPointerId = e.pointerId;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.pointerExceededDrag = false;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.clickPointerId || !this.pointerDownPos || this.pointerExceededDrag) {
      return;
    }
    if (Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 5) {
      this.pointerExceededDrag = true;
    }
  };

  private handlePointerCancel = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (e.pointerId === this.clickPointerId) {
      this.clickPointerId = null;
      this.pointerDownPos = null;
      this.pointerExceededDrag = false;
    }
  };

  private pickVisiblePlanetaryEvent(earthHitDist: number): PlanetaryEventSelection | null {
    if (!this.planetaryEventsLayer) return null;
    const hitMeshes = this.planetaryEventsLayer.getVisibleHitMeshes();
    if (hitMeshes.length === 0) return null;

    this.tmpCamLocal.copy(this.camera.position).applyMatrix4(this.invEarthWorldMatrix);
    const hits = this.raycaster.intersectObjects(hitMeshes, false);
    const visibleHit = hits.find((h) => {
      if (h.distance > earthHitDist + 0.015) return false;
      const anchorPos = h.object.parent ? h.object.parent.position : h.object.position;
      this.tmpMarkerNormal.copy(anchorPos).normalize();
      this.tmpToCam.subVectors(this.tmpCamLocal, anchorPos);
      return this.tmpMarkerNormal.dot(this.tmpToCam) > -0.02;
    });
    if (!visibleHit) return null;
    return this.planetaryEventsLayer.getEventFromObject(visibleHit.object) ?? null;
  }

  private pickVisibleLandmark(earthHitDist: number): GeoLocation | null {
    if (!this.layers.landmarks || !this.landmarkLayer) return null;
    this.tmpCamLocal.copy(this.camera.position).applyMatrix4(this.invEarthWorldMatrix);
    return this.landmarkLayer.pick(this.raycaster, this.tmpCamLocal, earthHitDist);
  }

  private handlePointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    const isPrimaryClick =
      e.button === 0 &&
      e.pointerId === this.clickPointerId &&
      this.pointerDownPos !== null &&
      !this.pointerExceededDrag;

    const downPos = this.pointerDownPos;
    if (e.pointerId === this.clickPointerId || this.activePointers.size === 0) {
      this.clickPointerId = null;
      this.pointerDownPos = null;
      this.pointerExceededDrag = false;
    }

    if (!isPrimaryClick || !downPos || !this.renderer) return;
    const dx = e.clientX - downPos.x;
    const dy = e.clientY - downPos.y;

    // Ignore orbit drags
    if (Math.hypot(dx, dy) > 5) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // Compute Earth's displaced-terrain intersection first so far-hemisphere markers & satellites
    // occluded behind Earth are cleanly rejected and oblique mountain clicks match visible relief.
    this.earthSpinGroup.updateMatrixWorld(true);
    this.invEarthWorldMatrix.copy(this.earthSpinGroup.matrixWorld).invert();
    this.tmpRayOriginLocal.copy(this.raycaster.ray.origin).applyMatrix4(this.invEarthWorldMatrix);
    this.tmpRayDirLocal
      .copy(this.raycaster.ray.direction)
      .transformDirection(this.invEarthWorldMatrix)
      .normalize();

    const earthHit = this.earthMesh
      ? intersectDisplacedEarth(
          this.tmpRayOriginLocal,
          this.tmpRayDirLocal,
          this.textures?.sampleShapedLandHeight ?? (() => 0),
          this.layers.terrainRelief,
          this.layers.displacementScale,
        )
      : null;
    const earthHitDist = earthHit ? earthHit.distance : Infinity;

    // Measurement mode (Shift+Click shortcut or active Measure tool)
    if (e.shiftKey || isMeasuring(this.selection)) {
      const eventHit = this.pickVisiblePlanetaryEvent(earthHitDist);
      if (eventHit) {
        const label =
          eventHit.kind === 'earthquake'
            ? `M${eventHit.event.mag.toFixed(1)} ${eventHit.event.place}`
            : eventHit.event.title;
        this.dropMeasurementPoint({ lat: eventHit.event.lat, lon: eventHit.event.lon, label });
        return;
      }

      const lmHit = this.pickVisibleLandmark(earthHitDist);
      if (lmHit) {
        this.dropMeasurementPoint({ lat: lmHit.lat, lon: lmHit.lon, label: lmHit.name });
        return;
      }

      if (earthHit) {
        const nearest = findNearestLocation(earthHit.lat, earthHit.lon);
        const label = nearest.distanceKm <= 65 ? `Near ${nearest.location.name}` : undefined;
        this.dropMeasurementPoint({ lat: earthHit.lat, lon: earthHit.lon, label });
      }
      return;
    }

    // 1. Check Satellite hits strictly in front of Earth
    if (this.layers.satellites && this.satelliteSystem) {
      const satMeshes = this.satelliteSystem.getVisibleHitMeshes();
      const satHits = satMeshes.length > 0 ? this.raycaster.intersectObjects(satMeshes, false) : [];
      const visibleSatHit = satHits.find((h) => h.distance < earthHitDist);
      if (visibleSatHit) {
        const noradId = this.satelliteSystem.getNoradFromObject(visibleSatHit.object);
        if (noradId !== null) {
          this.selectSatellite(noradId, false);
          return;
        }
      }
    }

    // 2. Check Live Planetary Event markers strictly in front of Earth & facing the camera
    const visibleEventHit = this.pickVisiblePlanetaryEvent(earthHitDist);
    if (visibleEventHit) {
      this.selectPlanetaryEvent(visibleEventHit, false);
      return;
    }

    // 3. Check Landmark beacon hits strictly in front of Earth & facing the camera
    const visibleLmHit = this.pickVisibleLandmark(earthHitDist);
    if (visibleLmHit) {
      this.focusLocation(visibleLmHit);
      return;
    }

    // 4. Inspect displaced Earth surface coordinates
    if (earthHit) {
      this.inspectSurfacePoint(earthHit.lat, earthHit.lon);
    }
  };

  private syncCountryBorders(): void {
    if (this.countryBorders) {
      this.countryBorders.segments.visible = this.layers.countryBorders;
      if (this.layers.countryBorders) {
        this.countryBorders.setDisplacement(this.layers.terrainRelief ? this.layers.displacementScale : 0);
      }
    } else if (this.layers.countryBorders && !this.loadingBorders && this.textures) {
      this.loadingBorders = true;
      // Leave the atlas out of the startup bundle. Recheck the toggle after a slow import.
      void import('./CountryBorders').then(({ CountryBorders }) => {
        if (this.disposed || !this.layers.countryBorders || !this.textures) return;
        this.countryBorders = new CountryBorders(this.textures.sampleShapedLandHeight);
        this.earthSpinGroup.add(this.countryBorders.segments);
        this.syncCountryBorders();
      }).catch(() => {
        if (this.disposed || !this.layers.countryBorders) return;
        this.layers.countryBorders = false;
        this.onBorderError?.();
      }).finally(() => {
        this.loadingBorders = false;
      });
    }
  }

  // --- Public Imperative Controls called by React HUD ---

  public updateLayers(patch: Partial<LayerSettings>): void {
    const cleanPatch: Partial<LayerSettings> = {};
    for (const [key, value] of Object.entries(patch) as [
      keyof LayerSettings,
      LayerSettings[keyof LayerSettings] | undefined,
    ][]) {
      if (value === undefined) continue;
      if (key === 'displacementScale') {
        if (typeof value === 'number' && Number.isFinite(value)) {
          cleanPatch.displacementScale = THREE.MathUtils.clamp(value, 0, SETTING_LIMITS.maxDisplacementScale);
        }
      } else {
        (cleanPatch as Record<string, unknown>)[key] = value;
      }
    }

    const cloudModeChanged =
      cleanPatch.liveClouds !== undefined && cleanPatch.liveClouds !== this.layers.liveClouds;
    const auroraModeChanged =
      cleanPatch.liveAurora !== undefined && cleanPatch.liveAurora !== this.layers.liveAurora;
    const reliefChanged =
      (cleanPatch.terrainRelief !== undefined &&
        cleanPatch.terrainRelief !== this.layers.terrainRelief) ||
      (cleanPatch.displacementScale !== undefined &&
        cleanPatch.displacementScale !== this.layers.displacementScale);
    // The selection owns satellite and event visibility, and drops whatever they hide.
    this.dispatch({ type: 'setLayers', layers: cleanPatch });
    this.layers = { ...this.layers, ...cleanPatch };
    if (cleanPatch.countryBorders !== undefined || reliefChanged) this.syncCountryBorders();
    if (cloudModeChanged) {
      this.applyActiveCloudTexture();
      if (this.layers.liveClouds && !this.liveCloudTexture && this.cloudSyncStatus !== 'syncing') {
        void this.syncLiveClouds();
      }
    }
    if (auroraModeChanged && this.layers.liveAurora && !this.ovationGrid && this.auroraSyncStatus !== 'syncing') {
      void this.syncLiveSpaceWeather();
    }
    if (reliefChanged) {
      this.landmarkLayer?.syncTerrainRelief(
        this.layers.terrainRelief,
        this.layers.displacementScale,
      );
      this.planetaryEventsLayer?.syncTerrainRelief(
        this.layers.terrainRelief,
        this.layers.displacementScale,
      );
      this.measurementLayer?.syncTerrainRelief(
        this.layers.terrainRelief,
        this.layers.displacementScale,
      );
    }
    this.emitTelemetryNow();
  }

  public setLiveUtc(): void {
    this.settleSimulationClock();
    this.isLiveUtc = true;
    this.isPlaying = true;
    this.timeScale = 1;
    this.simulationDateMs = Date.now();
    this.applyAstronomyFrame(computeAstronomyState(new Date(this.simulationDateMs)));
    this.emitTelemetryNow();
  }

  public setPlaying(playing: boolean): void {
    this.settleSimulationClock();
    if (!playing) {
      this.isLiveUtc = false;
    }
    this.isPlaying = playing;
    this.emitTelemetryNow();
  }

  public setTimeScale(scale: number): void {
    if (!Number.isFinite(scale)) return;
    this.settleSimulationClock();
    const safeScale = THREE.MathUtils.clamp(scale, -SETTING_LIMITS.maxTimeScale, SETTING_LIMITS.maxTimeScale);
    this.timeScale = safeScale;
    this.isLiveUtc = safeScale === 1 && Math.abs(this.simulationDateMs - Date.now()) < 2000;
    this.isPlaying = true;
    this.emitTelemetryNow();
  }

  /** Set the whole clock at once. Set part by part, a running clock moves between the parts. */
  private setClock(dateMs: number, scale: number, playing: boolean): void {
    if (!Number.isFinite(dateMs) || !Number.isFinite(scale)) return;
    this.settleSimulationClock();
    this.isLiveUtc = false;
    this.isPlaying = playing;
    this.timeScale = THREE.MathUtils.clamp(scale, -SETTING_LIMITS.maxTimeScale, SETTING_LIMITS.maxTimeScale);
    this.simulationDateMs = THREE.MathUtils.clamp(dateMs, MIN_SIM_DATE_MS, MAX_SIM_DATE_MS);
    this.applyAstronomyFrame(computeAstronomyState(new Date(this.simulationDateMs)));
    this.emitTelemetryNow();
  }

  public setSimulationDate(dateMs: number): void {
    if (!Number.isFinite(dateMs)) return;
    this.settleSimulationClock();
    this.isLiveUtc = false;
    this.simulationDateMs = THREE.MathUtils.clamp(dateMs, MIN_SIM_DATE_MS, MAX_SIM_DATE_MS);
    this.applyAstronomyFrame(computeAstronomyState(new Date(this.simulationDateMs)));
    this.emitTelemetryNow();
  }

  public jumpToNextSolarEclipse(): SolarEclipseInfo | null {
    const searchStartMs = Math.min(this.simulationDateMs + 1_000, MAX_SIM_DATE_MS);
    const eclipse = findNextCentralSolarEclipse(searchStartMs);
    if (!eclipse || eclipse.peakMs > MAX_SIM_DATE_MS) return null;

    if (!this.layers.moon) {
      this.updateLayers({ moon: true });
    }
    this.dispatch({ type: 'cameraFlight' });
    this.setClock(eclipse.peakMs, 60, true);
    const dir = this.latLonToWorldDirection(eclipse.lat, eclipse.lon);
    this.cameraController?.flyToDirection(dir, 2.15, new THREE.Vector3(0, 0, 0), 1.15);
    return eclipse;
  }

  /** The one place the selection changes. The rules live in selection.ts. */
  private dispatch(action: SelectionAction, fromLink = false): void {
    if (!fromLink && CHOOSES_SELECTION[action.type] && this.pendingLinkSelection) {
      this.pendingLinkSelection = null;
      // The caller may start another flight after dispatch returns. The frame loop announces
      // once that flight has finished, so the notice is not spent while the view is still moving.
      this.linkAnnouncementPending = true;
    }
    const prev = { selection: this.selection, layers: this.layers };
    const next = reduceSelection(prev, action);
    this.selection = next.selection;
    this.layers = next.layers;
    syncSelectionView(prev, next, this.selectionView);
  }

  public inspectSurfacePoint(lat: number, lon: number, matchedLocation?: GeoLocation): void {
    this.dispatch({ type: 'inspect', lat, lon, matchedLocation });
    this.emitTelemetryNow();
  }

  public selectPlanetaryEvent(selection: PlanetaryEventSelection, flyTo = true): void {
    this.dispatch({ type: 'selectEvent', event: selection });
    if (flyTo) {
      const dir = this.latLonToWorldDirection(selection.event.lat, selection.event.lon);
      this.cameraController?.flyToDirection(dir, 1.78);
    }
    this.emitTelemetryNow();
  }

  public startMeasurement(startEndpoint?: MeasurementEndpoint): void {
    this.dispatch({ type: 'startMeasurement', start: startEndpoint });
    this.emitTelemetryNow();
  }

  public dropMeasurementPoint(endpoint: MeasurementEndpoint): void {
    this.dispatch({ type: 'dropMeasurementPoint', endpoint });
    this.emitTelemetryNow();
  }

  public clearMeasurement(): void {
    this.dispatch({ type: 'clearMeasurement' });
    this.emitTelemetryNow();
  }

  public setMeasurementCursor(fraction: number | null): void {
    this.measurementLayer?.setCursor(fraction);
  }

  public clearSelection(): void {
    this.dispatch({ type: 'clear' });
    this.emitTelemetryNow();
  }

  public focusLocation(loc: GeoLocation): void {
    this.inspectSurfacePoint(loc.lat, loc.lon, loc);
    const dir = this.latLonToWorldDirection(loc.lat, loc.lon);
    this.cameraController?.flyToDirection(dir, loc.cameraDistance ?? 1.72);
  }

  public setPlaceCardSize(width: number, height: number): void {
    this.placeFraming.setCard(this.container.clientWidth, this.container.clientHeight, width, height, {
      instant: this.reducedMotion?.matches === true,
    });
  }

  public zoomCloserToInspection(): void {
    const target = selectionPin(this.selection);
    if (!target) return;
    this.dispatch({ type: 'zoomCloser' });
    this.emitTelemetryNow();
    const dir = this.latLonToWorldDirection(target.lat, target.lon);
    this.cameraController?.flyToDirection(dir, 1.32, new THREE.Vector3(0, 0, 0), 1.0);
  }

  public selectSatellite(noradId: number, follow = false): void {
    const alreadyFollowing = followedSatellite(this.selection) === noradId;
    this.dispatch({ type: 'selectSatellite', noradId, follow });
    if (follow && alreadyFollowing) {
      // Asking again to follow the satellite being followed restores the standard chase view.
      this.cameraController?.reframeFollow();
    } else if (!follow) {
      const simDate = new Date(this.simulationDateMs);
      const astro = computeAstronomyState(simDate);
      this.applyAstronomyFrame(astro);
      const effectiveDisp = this.layers.terrainRelief ? this.layers.displacementScale : 0;
      this.satelliteSystem?.update(
        simDate,
        astro.sunDirectionEq,
        this.camera.position.length(),
        this.layers.satellites,
        1.006 + effectiveDisp,
      );
      this.eclipticTiltGroup.updateMatrixWorld(true);
      const pos = this.satelliteSystem?.getWorldPosition(noradId, this.tmpSatWorld);
      if (pos) {
        const dir = pos.clone().normalize();
        const dist = Math.max(pos.length() + 0.85, 2.05);
        this.cameraController?.flyToDirection(dir, dist, new THREE.Vector3(0, 0, 0), 1.25);
      }
    }
    this.emitTelemetryNow();
  }

  public toggleFollowSatellite(noradId: number): void {
    this.dispatch({ type: 'toggleFollow', noradId });
    this.emitTelemetryNow();
  }

  /** Active SGP4 orbital sources for overhead pass prediction (live orbits once synced). */
  public getSatellitePassSources(): SatellitePassSource[] {
    return this.satelliteSystem?.getPassSources() ?? [];
  }

  /**
   * Jump simulation time to a satellite pass over `(lat, lon)`, ensure the satellites layer is on,
   * play forward at `scale` (default 60×), and reframe the camera onto the rotated surface point
   * so both the place pin and the overhead spacecraft arc stay in view.
   */
  public watchSatellitePass(riseMs: number, lat: number, lon: number, scale = 60): void {
    if (
      !Number.isFinite(riseMs) ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      !Number.isFinite(scale) ||
      lat < -90 ||
      lat > 90
    ) {
      return;
    }
    if (!this.layers.satellites) {
      this.updateLayers({ satellites: true });
    }
    this.dispatch({ type: 'cameraFlight' });
    this.setClock(riseMs, scale, true);
    const dir = this.latLonToWorldDirection(lat, lon);
    this.cameraController?.flyToDirection(dir, 1.92, new THREE.Vector3(0, 0, 0), 1.15);
  }

  /** Read what the engine shows, for checks such as the debug hook. Changes nothing. */
  public observe(): EngineObservation {
    const simDateMs = this.currentSimulationDateMs();
    return {
      ready: this.textures !== null && (this.rafId !== null || this.frameTimerId !== null),
      telemetry: this.buildTelemetry(computeAstronomyState(new Date(simDateMs)), simDateMs),
      layers: { ...this.layers },
      camera: {
        view: this.getCameraViewState(),
        distance: this.camera.position.length(),
        motion: this.cameraController?.motion ?? 'still',
        framing: this.placeFraming.moving,
      },
      scene: {
        following: this.cameraController?.following ?? false,
        highlight: this.satelliteSystem?.getSelected() ?? null,
        pin: this.landmarkLayer?.getPin() ?? null,
        measured: this.measurementLayer?.getEndpoints() ?? [],
        eventLayers: this.planetaryEventsLayer?.getVisibility() ?? { earthquakes: false, naturalEvents: false, wildfires: false },
      },
      link: { opened: this.linksOpened, restoring: this.pendingLinkSelection !== null, problems: this.linkProblems },
    };
  }

  /** What a share link records: see shareLink.ts. */
  public getSharedState(): SharedState {
    return {
      view: this.getCameraViewState(),
      layers: { ...this.layers },
      time: this.isLiveUtc
        ? { kind: 'live' }
        : { kind: 'fixed', atMs: this.currentSimulationDateMs(), scale: this.timeScale, playing: this.isPlaying },
      selection: shareSelection(this.selection),
    };
  }

  /**
   * Show a share link: its layers and time, then its camera, then its selection. The selection
   * waits for the scene, and an event waits for its feed. onLinkOpened runs once that selection
   * is decided and the camera has arrived.
   */
  public openSharedLink(link: ParsedLink): void {
    const { layers, time, view, selection } = link.state;
    // A new link replaces one that was waiting to be announced.
    this.linkAnnouncementPending = false;
    this.updateLayers(layers);
    if (time.kind === 'live') this.setLiveUtc();
    else this.setClock(time.atMs, time.scale, time.playing);
    this.restoreViewState(view);
    this.pendingLinkSelection = selection;
    this.linkProblems = link.problems;
    this.linksOpened += 1;
    this.showPendingLinkSelection();
  }

  private showPendingLinkSelection(): void {
    const shared = this.pendingLinkSelection;
    // The link's camera flight starts when the scene is built, and a flight ends a follow, so wait for it.
    if (!shared || !this.textures) return;
    const plan = planSelection(shared, {
      place: getLocationById,
      hasSatellite: (noradId) => TRACKED_SATELLITES.some((satellite) => satellite.noradId === noradId),
      earthquakes: this.earthquakes,
      naturalEvents: this.naturalEvents,
    });
    if (plan.status === 'wait') return;
    this.pendingLinkSelection = null;
    for (const action of plan.actions) this.dispatch(action, true);
    if (plan.problem) this.linkProblems = [...this.linkProblems, plan.problem];
    this.emitTelemetryNow();
    this.linkAnnouncementPending = true;
  }

  /**
   * The opening flight advances at most 0.12s per frame, and a software renderer waits between
   * frames, so the flight can run longer than the toast stays up. Announce when the view has
   * arrived and the quiet wait in idle() is about to start, not when the selection resolves.
   */
  private linkViewHasArrived(): boolean {
    const motion = this.cameraController?.motion;
    if (motion === undefined) return false;
    switch (motion) {
      case 'still':
      case 'following':
        return !this.placeFraming.moving;
      case 'flying':
      case 'approaching':
        return false;
      default: {
        const unexpected: never = motion;
        return unexpected;
      }
    }
  }

  private announceOpenedLink(): void {
    if (!this.linkAnnouncementPending || this.disposed) return;
    if (!this.linkViewHasArrived()) return;
    this.linkAnnouncementPending = false;
    this.onLinkOpened?.(this.linkProblems);
  }

  public getCameraViewState(): CameraViewState {
    return captureViewState(
      this.camera.position,
      this.cameraController?.controls.target ?? new THREE.Vector3(),
      this.earthSpinGroup.getWorldQuaternion(new THREE.Quaternion()),
    );
  }

  public restoreViewState(view: CameraViewState): void {
    if (!this.textures) {
      this.pendingInitialView = view;
      return;
    }
    this.flyToView(view, false);
  }

  private flyToView(view: CameraViewState, initial: boolean): void {
    if (!this.cameraController) return;
    this.dispatch({ type: 'cameraFlight' });
    const { direction, distance, target } = resolveViewState(
      view, this.earthSpinGroup.getWorldQuaternion(new THREE.Quaternion()),
    );
    if (initial) {
      this.cameraController.controls.target.copy(target);
      this.camera.position.copy(target).addScaledVector(direction, distance + 0.65);
      this.camera.lookAt(target);
    }
    this.cameraController.flyToDirection(direction, distance, target, initial ? 1.3 : 1.2);
  }

  public captureCleanSnapshotDataUrl(): string {
    if (this.contextLost || !this.renderer || !this.postProcessing) {
      throw new Error('WebGL rendering context is unavailable for snapshot capture.');
    }
    // Synchronize astronomy & uniforms before rendering synchronously on the current JS turn
    // so programmatic date/layer changes appear immediately in the HUD-free PNG.
    const simDate = new Date(this.simulationDateMs);
    const astro = computeAstronomyState(simDate);
    const shaderTime = this.elapsedSec % SHADER_TIME_PERIOD_SEC;
    this.applyAstronomyFrame(astro);
    this.syncSceneUniforms(simDate, astro, shaderTime);
    this.sunSystem?.update(astro.sunDirectionEq, this.camera, shaderTime);
    // Clean exports have no inspector, so center the original view for this frame.
    this.camera.clearViewOffset();
    try {
      this.postProcessing.render();
      return this.renderer.domElement.toDataURL('image/png');
    } finally {
      this.placeFraming.apply();
    }
  }

  public applyCameraPreset(preset: CameraPresetId): void {
    const astro = computeAstronomyState(new Date(this.simulationDateMs));
    this.applyAstronomyFrame(astro);
    // Every preset but the ISS flies somewhere the selection did not choose.
    if (preset !== 'iss') this.dispatch({ type: 'cameraFlight' });

    switch (preset) {
      case 'orbital': {
        const dir = this.latLonToWorldDirection(
          THREE.MathUtils.clamp(astro.subsolarLat * 0.55 + 16, -32, 36),
          astro.subsolarLon + 42,
        );
        this.cameraController?.flyToOverview((aspect) => ({ direction: dir, distance: orbitalDistance(aspect) }));
        break;
      }
      case 'terminator': {
        // Compute exact declination-aware dusk sunset hour angle: cos(H) = -tan(lat)*tan(dec)
        const targetLat = 22;
        const cosH = THREE.MathUtils.clamp(
          -Math.tan(THREE.MathUtils.degToRad(targetLat)) *
            Math.tan(THREE.MathUtils.degToRad(astro.sunDeclinationDeg)),
          -0.98,
          0.98,
        );
        const sunsetHourAngleDeg = THREE.MathUtils.radToDeg(Math.acos(cosH));
        const dir = this.latLonToWorldDirection(targetLat, astro.subsolarLon + sunsetHourAngleDeg);
        this.cameraController?.flyToDirection(dir, 2.45);
        break;
      }
      case 'iss': {
        this.selectSatellite(25544, true);
        break;
      }
      case 'aurora': {
        this.layers.auroras = true;
        // Frame the active night-side northern NOAA OVATION hotspot when live data is ready
        let targetLat = 66;
        let targetLon = astro.subsolarLon + 165;
        if (this.layers.liveAurora && this.ovationGrid && this.ovationGrid.maxProb >= 3) {
          const hot = findNightsideNorthAuroraTarget(
            this.ovationGrid,
            astro.subsolarLon,
            astro.subsolarLat,
          );
          if (hot.prob > 0) {
            targetLat = THREE.MathUtils.clamp(hot.lat, 58, 72);
            targetLon = hot.lon;
          }
        }
        const dir = this.latLonToWorldDirection(targetLat, targetLon);
        this.cameraController?.flyToDirection(dir, 2.08);
        break;
      }
      case 'himalayas': {
        // Dramatic low-angle oblique view over Mount Everest & Tibetan Plateau
        if (!this.layers.terrainRelief) this.layers.terrainRelief = true;
        this.layers.displacementScale = Math.max(this.layers.displacementScale, 0.028);
        this.syncCountryBorders();
        this.landmarkLayer?.syncTerrainRelief(
          this.layers.terrainRelief,
          this.layers.displacementScale,
        );
        this.planetaryEventsLayer?.syncTerrainRelief(
          this.layers.terrainRelief,
          this.layers.displacementScale,
        );
        this.measurementLayer?.syncTerrainRelief(
          this.layers.terrainRelief,
          this.layers.displacementScale,
        );
        const dir = this.latLonToWorldDirection(17.5, 84.5);
        this.cameraController?.flyToDirection(dir, 1.56);
        break;
      }
      case 'earth-moon': {
        this.layers.moon = true;
        this.layers.trueMoonScale = false;
        // Position camera behind Earth looking past its limb toward the Moon so both sit clearly in frame
        const moonWorld = astro.moonDirectionEq
          .clone()
          .applyQuaternion(this.eclipticTiltGroup.quaternion)
          .normalize();
        const sunWorld = this.tmpSunWorld.clone();
        this.cameraController?.flyToOverview((aspect) => earthMoonFrame(moonWorld, sunWorld, aspect));
        break;
      }
    }

    this.emitTelemetryNow();
  }

  private disposeTextures(textures: PlanetaryTextures): void {
    textures.day.dispose();
    textures.night.dispose();
    textures.clouds.dispose();
    textures.normal.dispose();
    textures.specular.dispose();
    textures.elevation.dispose();
    textures.stars.dispose();
    textures.moonAlbedo.dispose();
    textures.moonNormal.dispose();
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoop();
    if (this.bootSyncTimerId !== null) window.clearTimeout(this.bootSyncTimerId);
    if (this.tleTimerId !== null) window.clearTimeout(this.tleTimerId);
    if (this.spaceWeatherTimerId !== null) window.clearInterval(this.spaceWeatherTimerId);
    if (this.liveCloudTimerId !== null) window.clearInterval(this.liveCloudTimerId);
    if (this.planetaryEventsTimerId !== null) window.clearInterval(this.planetaryEventsTimerId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener('pointerdown', this.handlePointerDown);
      canvas.removeEventListener('pointermove', this.handlePointerMove);
      canvas.removeEventListener('pointerup', this.handlePointerUp);
      canvas.removeEventListener('pointercancel', this.handlePointerCancel);
      canvas.removeEventListener('webglcontextlost', this.handleContextLost);
      canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    }
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    this.earthMesh?.geometry.dispose();
    this.earthMaterial?.dispose();
    this.cloudMesh?.geometry.dispose();
    this.cloudMaterial?.dispose();
    this.atmosphereMesh?.geometry.dispose();
    this.atmosphereMaterial?.dispose();
    this.auroraLayer?.dispose();
    this.landmarkLayer?.dispose();
    this.countryBorders?.dispose();
    this.planetaryEventsLayer?.dispose();
    this.measurementLayer?.dispose();
    this.satelliteSystem?.dispose();
    this.starfield?.dispose();
    this.sunSystem?.dispose();
    this.moonSystem?.dispose();
    if (this.liveCloudTexture) {
      this.liveCloudTexture.dispose();
      this.liveCloudTexture = null;
    }
    if (this.textures) this.disposeTextures(this.textures);

    this.cameraController?.dispose();
    this.postProcessing?.dispose();
    if (this.renderer) {
      try {
        this.renderer.forceContextLoss();
      } catch {
        // Ignore if context is already lost
      }
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }
  }
}
