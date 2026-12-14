import * as THREE from 'three';
import { computeAstronomyState, computeSurfaceSolarInfo, type AstronomyState } from './AstronomySystem';
import { AuroraLayer } from './AuroraLayer';
import { CameraController } from './CameraController';
import { LandmarkLayer } from './LandmarkLayer';
import {
  EARTH_OBLIQUITY_RAD,
  EARTH_RADIUS_KM,
  formatCoordDMS,
  latLonToVector3,
} from './math/geo';
import { intersectDisplacedEarth } from './math/terrainRaycast';
import { MoonSystem } from './MoonSystem';
import { PostProcessingPipeline } from './PostProcessing';
import { SatelliteSystem } from './SatelliteSystem';
import { Starfield } from './Starfield';
import { SunSystem } from './SunSystem';
import { loadPlanetaryTextures, type PlanetaryTextures } from './TextureLoader';

import earthVert from './shaders/earth.vert.glsl?raw';
import earthFrag from './shaders/earth.frag.glsl?raw';
import cloudsVert from './shaders/clouds.vert.glsl?raw';
import cloudsFrag from './shaders/clouds.frag.glsl?raw';
import atmosphereVert from './shaders/atmosphere.vert.glsl?raw';
import atmosphereFrag from './shaders/atmosphere.frag.glsl?raw';

import { findNearestLocation } from '@/data/locations';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { fetchLiveSatelliteClouds } from '@/services/liveCloudService';
import {
  createOvationDataTexture,
  fetchLiveSpaceWeather,
  findNightsideNorthAuroraTarget,
  sampleOvationProbability,
  type ParsedOvationGrid,
} from '@/services/spaceWeatherService';
import { fetchLiveTles } from '@/services/tleService';
import type {
  CameraPresetId,
  GeoLocation,
  LayerSettings,
  LiveFeedStatus,
  LoadProgress,
  SurfaceInspection,
  TelemetrySnapshot,
} from '@/types/terra';

export const DEFAULT_LAYERS: LayerSettings = {
  atmosphere: true,
  clouds: true,
  liveClouds: true,
  cloudShadows: true,
  cityLights: true,
  auroras: true,
  liveAurora: true,
  terrainRelief: true,
  displacementScale: 0.018,
  landmarks: true,
  satellites: true,
  moon: true,
  trueMoonScale: false,
  eclipticTilt: true,
};

const CLOUD_RADIUS = 1.0085;
const ATMO_RADIUS = 1.055;
const SEA_LEVEL_NORM = 143 / 255;
const SPACE_WEATHER_REFRESH_MS = 15 * 60 * 1000;
const LIVE_CLOUDS_REFRESH_MS = 60 * 60 * 1000;

export class EarthEngine {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cameraController: CameraController;
  private readonly postProcessing: PostProcessingPipeline;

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

  private selectedSatelliteId: number | null = null;
  private followingSatelliteId: number | null = null;
  private inspectedCoords: { lat: number; lon: number; matchedLocation?: GeoLocation } | null = null;
  private currentInspection: SurfaceInspection | null = null;
  private tleSyncStatus: LiveFeedStatus = 'syncing';
  private cloudSyncStatus: LiveFeedStatus = 'syncing';
  private cloudSourceLabel = 'NASA 8K Mosaic';
  private liveCloudSourceLabel = 'EUMETSAT (3h)';
  private auroraSyncStatus: LiveFeedStatus = 'syncing';
  private ovationGrid: ParsedOvationGrid | null = null;
  private kpIndex: number | null = null;
  private geomagneticScale = 'Syncing';
  private auroraMaxProb: number | null = null;
  private auroraObservationIso: string | null = null;

  private readonly isSoftwareRenderer: boolean;

  private rafId: number | null = null;
  private frameTimerId: number | null = null;
  private bootSyncTimerId: number | null = null;
  private spaceWeatherTimerId: number | null = null;
  private liveCloudTimerId: number | null = null;
  private disposed = false;
  private lastFrameMs = performance.now();
  private elapsedSec = 0;
  private fpsSamples = 0;
  private fpsWindowStart = performance.now();
  private currentFps = 60;
  private lastTelemetryEmitMs = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private pointerDownPos: { x: number; y: number } | null = null;

  private readonly tmpSunWorld = new THREE.Vector3();
  private readonly tmpSunLocal = new THREE.Vector3();
  private readonly tmpSatWorld = new THREE.Vector3();
  private readonly tmpWorldDir = new THREE.Vector3();
  private readonly tmpRayOriginLocal = new THREE.Vector3();
  private readonly tmpRayDirLocal = new THREE.Vector3();
  private readonly tmpCamLocal = new THREE.Vector3();
  private readonly tmpMarkerNormal = new THREE.Vector3();
  private readonly tmpToCam = new THREE.Vector3();
  private readonly invEarthWorldMatrix = new THREE.Matrix4();
  private readonly invSpinQuat = new THREE.Quaternion();

  private readonly resizeObserver: ResizeObserver;
  private readonly onTelemetry: (snapshot: TelemetrySnapshot) => void;
  private readonly onProgress: (progress: LoadProgress) => void;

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
    },
  ) {
    this.container = container;
    this.onTelemetry = callbacks.onTelemetry;
    this.onProgress = callbacks.onProgress;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.isSoftwareRenderer = EarthEngine.detectSoftwareRenderer(this.renderer);
    const pr = this.isSoftwareRenderer ? 0.75 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#020408');

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.015, 420);
    this.camera.position.set(0, 0.65, 3.15);

    this.cameraController = new CameraController(this.camera, this.renderer.domElement);
    this.postProcessing = new PostProcessingPipeline(
      this.renderer,
      this.scene,
      this.camera,
      width,
      height,
      !this.isSoftwareRenderer,
    );

    // Unified celestial hierarchy: Ecliptic root -> 23.44° tilted EQJ inertial -> Earth sidereal spin
    this.eclipticTiltGroup.rotation.x = -EARTH_OBLIQUITY_RAD;
    this.scene.add(this.eclipticTiltGroup);
    this.eclipticTiltGroup.add(this.earthSpinGroup);

    // Light for miniature 3D satellite models
    this.sunLight = new THREE.DirectionalLight('#fff8ed', 2.4);
    this.eclipticTiltGroup.add(this.sunLight);
    this.scene.add(new THREE.AmbientLight('#38527a', 0.35));

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    void this.init();
  }

  private async init(): Promise<void> {
    try {
      const textures = await loadPlanetaryTextures(
        this.renderer,
        (p) => {
          if (!this.disposed) this.onProgress(p);
        },
        this.isSoftwareRenderer
          ? { maxUploadSize: 2048, anisotropyCap: 1 }
          : { anisotropyCap: 8 },
      );
      if (this.disposed) {
        this.disposeTextures(textures);
        return;
      }
      this.textures = textures;
      this.buildSceneObjects(textures);
      this.frameInitialOrbitalView();
      this.startLoop();

      // Launch background live feeds right after Frame 1 WebGL shader compilation completes
      // so initial GPU compilation never eats into network timeout budgets.
      this.bootSyncTimerId = window.setTimeout(() => {
        this.bootSyncTimerId = null;
        if (this.disposed) return;
        void this.syncLiveTles();
        void this.syncLiveClouds();
        void this.syncLiveSpaceWeather();
      }, 250);

      this.spaceWeatherTimerId = window.setInterval(() => {
        if (!this.disposed) void this.syncLiveSpaceWeather();
      }, SPACE_WEATHER_REFRESH_MS);
      this.liveCloudTimerId = window.setInterval(() => {
        if (!this.disposed) void this.syncLiveClouds();
      }, LIVE_CLOUDS_REFRESH_MS);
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
        uTime: { value: 0 },
        uCloudOffset: { value: 0 },
        uCloudRadius: { value: CLOUD_RADIUS },
        uCloudsEnabled: { value: 1 },
        uCloudShadowsEnabled: { value: 1 },
        uIsLiveClouds: { value: 0 },
        uCityLightsEnabled: { value: 1 },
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
    const cloudGeo = new THREE.SphereGeometry(CLOUD_RADIUS, 128, 64);
    this.cloudMaterial = new THREE.ShaderMaterial({
      vertexShader: cloudsVert,
      fragmentShader: cloudsFrag,
      uniforms: {
        uCloudsMap: { value: textures.clouds },
        uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
        uSunDirLocal: { value: new THREE.Vector3(1, 0, 0) },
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
    const atmoGeo = new THREE.SphereGeometry(ATMO_RADIUS, 96, 64);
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

    // 9. Real-time SGP4 satellite fleet (lives in inertial EQJ frame)
    this.satelliteSystem = new SatelliteSystem();
    this.eclipticTiltGroup.add(this.satelliteSystem.group);
  }

  private frameInitialOrbitalView(): void {
    // Open on a dramatic cinematic terminator angle (~38° off subsolar meridian)
    // so the user immediately sees sunlit continents, ocean sun-glint, sunset twilight band,
    // glowing Black Marble cities, and crisp sapphire Rayleigh atmosphere limb!
    const astro = computeAstronomyState(new Date(this.simulationDateMs));
    this.applyAstronomyFrame(astro);

    const viewLat = THREE.MathUtils.clamp(astro.subsolarLat * 0.55 + 18, -32, 36);
    const viewLon = astro.subsolarLon + 42;
    const worldDir = this.latLonToWorldDirection(viewLat, viewLon);

    // Start slightly wider and glide smoothly in for a refined entrance
    this.camera.position.copy(worldDir).multiplyScalar(4.05);
    this.camera.lookAt(0, 0, 0);
    this.cameraController.flyToDirection(worldDir, 3.35, new THREE.Vector3(0, 0, 0), 1.5);
  }

  private async syncLiveTles(): Promise<void> {
    this.tleSyncStatus = 'syncing';
    const ids = TRACKED_SATELLITES.map((s) => s.noradId);
    const liveRecords = await fetchLiveTles(ids);
    if (this.disposed || !this.satelliteSystem) return;
    const applied = this.satelliteSystem.applyLiveTles(liveRecords);
    this.tleSyncStatus = applied > 0 ? 'live' : 'cached';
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
    this.cloudSourceLabel = useLive ? this.liveCloudSourceLabel : 'NASA 8K Mosaic';
  }

  private async syncLiveClouds(): Promise<void> {
    if (!this.liveCloudTexture) {
      this.cloudSyncStatus = 'syncing';
    }
    const asset = await fetchLiveSatelliteClouds(
      this.renderer,
      this.isSoftwareRenderer
        ? { maxUploadSize: 2048, anisotropyCap: 1 }
        : { anisotropyCap: 8 },
    );
    if (this.disposed) {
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
    } else if (!this.liveCloudTexture) {
      this.cloudSyncStatus = 'cached';
      this.applyActiveCloudTexture();
    }
    this.emitTelemetryNow();
  }

  private async syncLiveSpaceWeather(): Promise<void> {
    if (!this.ovationGrid) {
      this.auroraSyncStatus = 'syncing';
    }
    const data = await fetchLiveSpaceWeather();
    if (this.disposed || !this.auroraLayer) return;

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
    } else if (!this.ovationGrid) {
      this.auroraSyncStatus = 'cached';
      if (this.kpIndex === null) {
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

    this.invSpinQuat.copy(this.earthSpinGroup.quaternion).invert();
    this.tmpSunLocal.copy(astro.sunDirectionEq).applyQuaternion(this.invSpinQuat).normalize();

    this.sunLight.position.copy(astro.sunDirectionEq).multiplyScalar(15);
  }

  private startLoop(): void {
    const scheduleNext = (frameWorkMs: number) => {
      if (this.disposed) return;
      if (this.isSoftwareRenderer || frameWorkMs > 55) {
        const delay = Math.min(90, Math.max(28, Math.round(frameWorkMs * 0.6)));
        this.frameTimerId = window.setTimeout(() => {
          this.frameTimerId = null;
          if (!this.disposed) {
            this.rafId = requestAnimationFrame(tick);
          }
        }, delay);
      } else {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    const tick = (nowMs: number) => {
      if (this.disposed) return;
      const workStart = performance.now();

      const rawDtMs = Math.max(0, nowMs - this.lastFrameMs);
      const dtSec = Math.min(rawDtMs / 1000, 0.12);
      this.lastFrameMs = nowMs;
      this.elapsedSec += dtSec;

      // Advance simulation clock using the actual unclamped frame duration so slow GPUs stay accurate
      if (this.isLiveUtc) {
        this.simulationDateMs = Date.now();
      } else if (this.isPlaying) {
        this.simulationDateMs += rawDtMs * this.timeScale;
      }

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

      const effectiveDisp = this.layers.terrainRelief ? this.layers.displacementScale : 0;
      const dynamicCloudRadius = Math.max(CLOUD_RADIUS, 1.0055 + effectiveDisp);

      // Update Earth surface uniforms
      if (this.earthMaterial) {
        const u = this.earthMaterial.uniforms;
        u.uSunDirWorld.value.copy(this.tmpSunWorld);
        u.uSunDirLocal.value.copy(this.tmpSunLocal);
        u.uTime.value = this.elapsedSec;
        u.uCloudOffset.value = this.cloudOffset;
        u.uCloudRadius.value = dynamicCloudRadius;
        u.uCloudsEnabled.value = this.layers.clouds ? 1 : 0;
        u.uCloudShadowsEnabled.value = this.layers.clouds && this.layers.cloudShadows ? 1 : 0;
        u.uIsLiveClouds.value = usingLiveClouds ? 1 : 0;
        u.uCityLightsEnabled.value = this.layers.cityLights ? 1 : 0;
        u.uAtmosphereEnabled.value = this.layers.atmosphere ? 1 : 0;
        u.uTerrainRelief.value = this.layers.terrainRelief ? 1 : 0;
        u.uDisplacementScale.value = this.layers.displacementScale;
      }

      // Update Cloud layer
      if (this.cloudMesh && this.cloudMaterial) {
        this.cloudMesh.visible = this.layers.clouds;
        if (this.layers.clouds) {
          this.cloudMesh.scale.setScalar(dynamicCloudRadius / CLOUD_RADIUS);
          this.cloudMaterial.uniforms.uSunDirWorld.value.copy(this.tmpSunWorld);
          this.cloudMaterial.uniforms.uSunDirLocal.value.copy(this.tmpSunLocal);
          this.cloudMaterial.uniforms.uCloudOffset.value = this.cloudOffset;
          this.cloudMaterial.uniforms.uTime.value = this.elapsedSec;
          this.cloudMaterial.uniforms.uAtmosphereEnabled.value = this.layers.atmosphere ? 1 : 0;
          this.cloudMaterial.uniforms.uIsLiveClouds.value = usingLiveClouds ? 1 : 0;
        }
      }

      // Update Atmosphere shell
      if (this.atmosphereMesh && this.atmosphereMaterial) {
        this.atmosphereMesh.visible = this.layers.atmosphere;
        if (this.layers.atmosphere) {
          this.atmosphereMaterial.uniforms.uSunDirWorld.value.copy(this.tmpSunWorld);
        }
      }

      // Update Polar Auroras (live NOAA SWPC OVATION or procedural dipole fallback)
      this.auroraLayer?.update(
        this.elapsedSec,
        this.tmpSunWorld,
        this.layers.auroras,
        this.layers.liveAurora,
        this.kpIndex,
      );

      // Update Moon
      this.moonSystem?.update(
        astro.moonDirectionEq,
        astro.moonDistanceKm,
        this.tmpSunWorld,
        this.layers.trueMoonScale,
        this.layers.moon,
      );

      // Update Satellites & Camera Follow
      const camDist = this.camera.position.length();
      this.satelliteSystem?.update(
        simDate,
        astro.sunDirectionEq,
        camDist,
        this.layers.satellites,
        1.006 + effectiveDisp,
      );

      let followPos: THREE.Vector3 | null = null;
      if (this.followingSatelliteId !== null && this.satelliteSystem && this.layers.satellites) {
        followPos = this.satelliteSystem.getWorldPosition(this.followingSatelliteId, this.tmpSatWorld);
      }

      this.cameraController.update(dtSec, followPos);

      // Update Sun billboard + Earth occlusion after camera updates
      this.sunSystem?.update(astro.sunDirectionEq, this.camera, this.elapsedSec);

      // Update Landmark markers & inspection reticle
      this.landmarkLayer?.setLandmarksVisible(this.layers.landmarks);
      this.landmarkLayer?.update(this.elapsedSec, this.camera.position.length());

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

      scheduleNext(performance.now() - workStart);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private refreshInspection(simDate: Date, astro: AstronomyState): SurfaceInspection | null {
    if (!this.inspectedCoords) return null;
    const { lat, lon, matchedLocation } = this.inspectedCoords;
    const sampled = this.textures?.sampleElevationMeters(lat, lon) ?? { elevationM: 0, isOcean: false };
    const solar = computeSurfaceSolarInfo(simDate, lat, lon, astro.subsolarLon);
    const nearestLocation = findNearestLocation(lat, lon);

    const inspection: SurfaceInspection = {
      lat,
      lon,
      latDMS: formatCoordDMS(lat, 'N', 'S'),
      lonDMS: formatCoordDMS(lon, 'E', 'W'),
      elevationM: matchedLocation ? matchedLocation.elevationM : sampled.elevationM,
      isOcean: matchedLocation ? matchedLocation.elevationM < 0 : sampled.isOcean,
      solarAltitudeDeg: solar.altitudeDeg,
      solarAzimuthDeg: solar.azimuthDeg,
      localSolarTime: solar.localSolarTime,
      daylightPhase: solar.daylightPhase,
      nearestLocation,
      matchedLocation,
      auroraProbPct: sampleOvationProbability(this.ovationGrid, lat, lon),
    };
    this.currentInspection = inspection;
    return inspection;
  }

  private emitTelemetry(astro: AstronomyState): void {
    const simDate = new Date(this.simulationDateMs);
    const inspection = this.refreshInspection(simDate, astro);
    const camAltitudeKm = Math.max(0, (this.camera.position.length() - 1.0) * EARTH_RADIUS_KM);

    this.onTelemetry({
      simulationDateMs: this.simulationDateMs,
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
      maxTextureSize: this.renderer.capabilities.maxTextureSize || 4096,
      satellites: this.satelliteSystem?.getTelemetryList() ?? [],
      selectedSatelliteId: this.selectedSatelliteId,
      followingSatelliteId: this.followingSatelliteId,
      inspection,
      tleSyncStatus: this.tleSyncStatus,
      cloudSyncStatus: this.cloudSyncStatus,
      cloudSourceLabel: this.cloudSourceLabel,
      auroraSyncStatus: this.auroraSyncStatus,
      kpIndex: this.kpIndex,
      geomagneticScale: this.geomagneticScale,
      auroraMaxProb: this.auroraMaxProb,
      auroraObservationIso: this.auroraObservationIso,
    });
  }

  private emitTelemetryNow(): void {
    const astro = computeAstronomyState(new Date(this.simulationDateMs));
    this.emitTelemetry(astro);
  }

  private handleResize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const pr = this.isSoftwareRenderer ? 0.75 : Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height);
    this.postProcessing.resize(width, height, pr);
  }

  private handleVisibilityChange = (): void => {
    if (!document.hidden) {
      // Prevent multi-minute simulation clock jumps when returning to a backgrounded tab
      this.lastFrameMs = performance.now();
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.pointerDownPos) return;
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;

    // Ignore orbit drags
    if (Math.hypot(dx, dy) > 5) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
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

    // 1. Check Satellite hits strictly in front of Earth
    if (this.layers.satellites && this.satelliteSystem) {
      const satHits = this.raycaster.intersectObjects(this.satelliteSystem.hitMeshes, false);
      const visibleSatHit = satHits.find((h) => h.distance < earthHitDist);
      if (visibleSatHit) {
        const noradId = this.satelliteSystem.getNoradFromObject(visibleSatHit.object);
        if (noradId !== null) {
          this.selectSatellite(noradId, false);
          return;
        }
      }
    }

    // 2. Check Landmark beacon hits strictly in front of Earth & facing the camera
    if (this.layers.landmarks && this.landmarkLayer) {
      this.tmpCamLocal.copy(this.camera.position).applyMatrix4(this.invEarthWorldMatrix);
      const lmHits = this.raycaster.intersectObjects(this.landmarkLayer.markerMeshes, false);
      const visibleLmHit = lmHits.find((h) => {
        if (h.distance > earthHitDist + 0.015) return false;
        this.tmpMarkerNormal.copy(h.object.position).normalize();
        this.tmpToCam.subVectors(this.tmpCamLocal, h.object.position);
        return this.tmpMarkerNormal.dot(this.tmpToCam) > -0.02;
      });
      if (visibleLmHit) {
        const loc = this.landmarkLayer.getLocationFromObject(visibleLmHit.object);
        if (loc) {
          this.focusLocation(loc);
          return;
        }
      }
    }

    // 3. Inspect displaced Earth surface coordinates
    if (earthHit) {
      this.inspectSurfacePoint(earthHit.lat, earthHit.lon);
    }
  };

  // --- Public Imperative Controls called by React HUD ---

  public updateLayers(patch: Partial<LayerSettings>): void {
    const cloudModeChanged =
      patch.liveClouds !== undefined && patch.liveClouds !== this.layers.liveClouds;
    const auroraModeChanged =
      patch.liveAurora !== undefined && patch.liveAurora !== this.layers.liveAurora;
    const reliefChanged =
      (patch.terrainRelief !== undefined && patch.terrainRelief !== this.layers.terrainRelief) ||
      (patch.displacementScale !== undefined &&
        patch.displacementScale !== this.layers.displacementScale);
    this.layers = { ...this.layers, ...patch };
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
    }
    this.emitTelemetryNow();
  }

  public setLiveUtc(): void {
    this.isLiveUtc = true;
    this.isPlaying = true;
    this.timeScale = 1;
    this.simulationDateMs = Date.now();
    this.emitTelemetryNow();
  }

  public setPlaying(playing: boolean): void {
    if (!playing) {
      this.isLiveUtc = false;
    }
    this.isPlaying = playing;
    this.emitTelemetryNow();
  }

  public setTimeScale(scale: number): void {
    this.timeScale = scale;
    this.isLiveUtc = scale === 1 && Math.abs(this.simulationDateMs - Date.now()) < 2000;
    this.isPlaying = true;
    this.emitTelemetryNow();
  }

  public setSimulationDate(dateMs: number): void {
    this.isLiveUtc = false;
    this.simulationDateMs = dateMs;
    this.emitTelemetryNow();
  }

  public inspectSurfacePoint(lat: number, lon: number, matchedLocation?: GeoLocation): void {
    this.followingSatelliteId = null;
    this.cameraController.setFollowMode(false);
    this.selectedSatelliteId = null;
    this.satelliteSystem?.setSelected(null);

    this.inspectedCoords = { lat, lon, matchedLocation };
    this.landmarkLayer?.setPin(lat, lon);
    this.emitTelemetryNow();
  }

  public clearSelection(): void {
    this.inspectedCoords = null;
    this.currentInspection = null;
    this.selectedSatelliteId = null;
    this.followingSatelliteId = null;
    this.cameraController.setFollowMode(false);
    this.satelliteSystem?.setSelected(null);
    this.landmarkLayer?.clearPin();
    this.emitTelemetryNow();
  }

  public focusLocation(loc: GeoLocation): void {
    this.inspectSurfacePoint(loc.lat, loc.lon, loc);
    const dir = this.latLonToWorldDirection(loc.lat, loc.lon);
    this.cameraController.flyToDirection(dir, loc.cameraDistance ?? 1.72);
  }

  public zoomCloserToInspection(): void {
    if (!this.inspectedCoords) return;
    const dir = this.latLonToWorldDirection(this.inspectedCoords.lat, this.inspectedCoords.lon);
    this.cameraController.flyToDirection(dir, 1.32, new THREE.Vector3(0, 0, 0), 1.0);
  }

  public selectSatellite(noradId: number, follow = false): void {
    this.inspectedCoords = null;
    this.currentInspection = null;
    this.landmarkLayer?.clearPin();

    if (!this.layers.satellites) {
      this.layers.satellites = true;
    }

    this.selectedSatelliteId = noradId;
    this.satelliteSystem?.setSelected(noradId);

    if (follow) {
      this.followingSatelliteId = noradId;
      this.cameraController.setFollowMode(true);
    } else {
      this.followingSatelliteId = null;
      this.cameraController.setFollowMode(false);
      const pos = this.satelliteSystem?.getWorldPosition(noradId, this.tmpSatWorld);
      if (pos) {
        const dir = pos.clone().normalize();
        const dist = Math.max(pos.length() + 0.85, 2.05);
        this.cameraController.flyToDirection(dir, dist, new THREE.Vector3(0, 0, 0), 1.25);
      }
    }

    this.emitTelemetryNow();
  }

  public toggleFollowSatellite(noradId: number): void {
    if (this.followingSatelliteId === noradId) {
      this.followingSatelliteId = null;
      this.cameraController.setFollowMode(false);
    } else {
      this.selectSatellite(noradId, true);
      return;
    }
    this.emitTelemetryNow();
  }

  public applyCameraPreset(preset: CameraPresetId): void {
    const astro = computeAstronomyState(new Date(this.simulationDateMs));
    this.applyAstronomyFrame(astro);

    switch (preset) {
      case 'orbital': {
        this.followingSatelliteId = null;
        this.cameraController.setFollowMode(false);
        const dir = this.latLonToWorldDirection(
          THREE.MathUtils.clamp(astro.subsolarLat * 0.55 + 16, -32, 36),
          astro.subsolarLon + 42,
        );
        this.cameraController.flyToDirection(dir, 3.35);
        break;
      }
      case 'terminator': {
        this.followingSatelliteId = null;
        this.cameraController.setFollowMode(false);
        // Frame directly over the dusk sunset terminator (~88° east of subsolar meridian)
        const dir = this.latLonToWorldDirection(22, astro.subsolarLon + 86);
        this.cameraController.flyToDirection(dir, 2.45);
        break;
      }
      case 'iss': {
        this.selectSatellite(25544, true);
        break;
      }
      case 'aurora': {
        this.followingSatelliteId = null;
        this.cameraController.setFollowMode(false);
        this.layers.auroras = true;
        // Frame the active night-side northern NOAA OVATION hotspot when live data is ready
        let targetLat = 66;
        let targetLon = astro.subsolarLon + 165;
        if (this.layers.liveAurora && this.ovationGrid && this.ovationGrid.maxProb >= 3) {
          const hot = findNightsideNorthAuroraTarget(this.ovationGrid, astro.subsolarLon);
          if (hot.prob > 0) {
            targetLat = THREE.MathUtils.clamp(hot.lat, 58, 72);
            targetLon = hot.lon;
          }
        }
        const dir = this.latLonToWorldDirection(targetLat, targetLon);
        this.cameraController.flyToDirection(dir, 2.08);
        break;
      }
      case 'himalayas': {
        this.followingSatelliteId = null;
        this.cameraController.setFollowMode(false);
        // Dramatic low-angle oblique view over Mount Everest & Tibetan Plateau
        if (!this.layers.terrainRelief) this.layers.terrainRelief = true;
        this.layers.displacementScale = Math.max(this.layers.displacementScale, 0.028);
        this.landmarkLayer?.syncTerrainRelief(
          this.layers.terrainRelief,
          this.layers.displacementScale,
        );
        const dir = this.latLonToWorldDirection(17.5, 84.5);
        this.cameraController.flyToDirection(dir, 1.56);
        break;
      }
      case 'earth-moon': {
        this.followingSatelliteId = null;
        this.cameraController.setFollowMode(false);
        this.layers.moon = true;
        this.layers.trueMoonScale = false;
        // Position camera behind Earth looking past its limb toward the Moon so both sit clearly in frame
        const moonWorld = astro.moonDirectionEq
          .clone()
          .applyQuaternion(this.eclipticTiltGroup.quaternion)
          .normalize();
        const up = new THREE.Vector3(0, 1, 0);
        const side = new THREE.Vector3().crossVectors(up, moonWorld);
        if (side.lengthSq() < 0.01) side.set(1, 0, 0);
        side.normalize();
        // Prefer the sunlit hemisphere so both Earth and Moon show crisp illuminated phases
        if (side.dot(this.tmpSunWorld) < 0) side.negate();
        this.tmpWorldDir
          .copy(side)
          .multiplyScalar(0.94)
          .addScaledVector(up, 0.14)
          .addScaledVector(moonWorld, -0.22)
          .normalize();
        this.cameraController.flyToDirection(this.tmpWorldDir, 12.8, moonWorld.clone().multiplyScalar(4.4), 1.5);
        break;
      }
    }

    this.emitTelemetryNow();
  }

  public getCurrentInspection(): SurfaceInspection | null {
    return this.currentInspection;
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
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.frameTimerId !== null) window.clearTimeout(this.frameTimerId);
    if (this.bootSyncTimerId !== null) window.clearTimeout(this.bootSyncTimerId);
    if (this.spaceWeatherTimerId !== null) window.clearInterval(this.spaceWeatherTimerId);
    if (this.liveCloudTimerId !== null) window.clearInterval(this.liveCloudTimerId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    this.earthMesh?.geometry.dispose();
    this.earthMaterial?.dispose();
    this.cloudMesh?.geometry.dispose();
    this.cloudMaterial?.dispose();
    this.atmosphereMesh?.geometry.dispose();
    this.atmosphereMaterial?.dispose();
    this.auroraLayer?.dispose();
    this.landmarkLayer?.dispose();
    this.satelliteSystem?.dispose();
    this.starfield?.dispose();
    this.sunSystem?.dispose();
    this.moonSystem?.dispose();
    if (this.liveCloudTexture) {
      this.liveCloudTexture.dispose();
      this.liveCloudTexture = null;
    }
    if (this.textures) this.disposeTextures(this.textures);

    this.cameraController.dispose();
    this.postProcessing.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
