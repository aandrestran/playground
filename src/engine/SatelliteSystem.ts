import * as THREE from 'three';
import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  gstime,
} from 'satellite.js';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { EARTH_RADIUS_KM, eqjToThree, latLonToVector3 } from './math/geo';
import type { SatelliteDefinition, SatelliteTelemetry } from '@/types/terra';
import type { OrbitRecord } from '../../api/_lib/orbitCore.js';
import { isBeyondOrbitReach, orbitFromRecord, propagateOrbit, type Orbit } from './orbit';
import type { SatellitePassSource } from './satellitePasses';
import { computeSatelliteFootprint } from './satelliteFootprint';

const MIN_ORBIT_VISUAL_RADIUS = 1.066;
const ORBIT_CURVE_STEPS = 128;
const ORBIT_CURVE_MAX_VERTS = ORBIT_CURVE_STEPS + 1;
const ORBIT_REBUILD_MIN_WALL_MS = 250;

const GROUND_TRACK_PAST_FRAC = 0.35;
const GROUND_TRACK_FUTURE_FRAC = 1.0;
const GROUND_TRACK_BUFFER_FRAC = 0.25;
const GROUND_TRACK_CACHE_STEPS = 185;
const GROUND_TRACK_MAX_CACHE_VERTS = GROUND_TRACK_CACHE_STEPS + 1;
const GROUND_TRACK_MAX_SLICE_VERTS = GROUND_TRACK_MAX_CACHE_VERTS + 2;
const GROUND_TRACK_REBUILD_MIN_WALL_MS = 250;
const MIN_DISCRETE_JUMP_MS = 30 * 60_000;
const MAX_CONTINUOUS_TIME_SCALE = 120_000;

const ORIGIN = new THREE.Vector3(0, 0, 0);
const UP_Y = new THREE.Vector3(0, 1, 0);
const LOCAL_Z = new THREE.Vector3(0, 0, 1);

const FOOTPRINT_CAP_VERT = /* glsl */ `
  uniform float uCapAngleRad;
  uniform float uRadius;
  varying float vRingFrac;

  void main() {
    float theta = position.x * uCapAngleRad;
    float phi = position.y;
    float sinT = sin(theta);
    vec3 localPos = vec3(sinT * cos(phi), sinT * sin(phi), cos(theta)) * uRadius;
    vRingFrac = position.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
  }
`;

const FOOTPRINT_CAP_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uColor;
  varying float vRingFrac;

  void main() {
    float rim = smoothstep(0.52, 1.0, vRingFrac);
    float alpha = 0.035 + rim * rim * 0.145;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

function buildUnitCircleGeometry(segments = 96): THREE.BufferGeometry {
  const positions = new Float32Array(segments * 3);
  for (let i = 0; i < segments; i++) {
    const phi = (i / segments) * Math.PI * 2;
    positions[i * 3] = Math.cos(phi);
    positions[i * 3 + 1] = Math.sin(phi);
    positions[i * 3 + 2] = 0;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geo;
}

/** Polar grid storing (ringFrac, phi, 0) in position so the vertex shader projects an exact curved spherical cap. */
function buildSphericalCapParamGeometry(rings = 8, segments = 96): THREE.BufferGeometry {
  const vertCount = (rings + 1) * (segments + 1);
  const positions = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  let ptr = 0;
  for (let r = 0; r <= rings; r++) {
    const ringFrac = r / rings;
    for (let s = 0; s <= segments; s++) {
      const phi = (s / segments) * Math.PI * 2;
      positions[ptr++] = ringFrac;
      positions[ptr++] = phi;
      positions[ptr++] = 0;
    }
  }

  const stride = segments + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * stride + s;
      const b = (r + 1) * stride + s;
      const c = (r + 1) * stride + (s + 1);
      const d = r * stride + (s + 1);
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Tests whether a spacecraft at physical ECI/EQD position (in Earth radii, unclamped)
 * is sunlit under a cylindrical Earth shadow model.
 */
export function isPointInEarthSunlight(
  physicalPositionEq: THREE.Vector3,
  sunDirectionEq: THREE.Vector3,
): boolean {
  const projOnSun = physicalPositionEq.dot(sunDirectionEq);
  if (projOnSun >= 0) return true;
  const perpSq = physicalPositionEq.lengthSq() - projOnSun * projOnSun;
  return perpSq >= 1.0;
}

interface TrackedSatState {
  def: SatelliteDefinition;
  orbit: Orbit;
  tleSource: 'live' | 'cached';
  tleEpochIso: string;
  isValid: boolean;
  markerGroup: THREE.Group;
  hitMesh: THREE.Mesh;
  orbitLine: THREE.Line;
  orbitPosAttr: THREE.BufferAttribute;
  lastOrbitBuildMs: number;
  lastOrbitWallMs: number;
  positionEq: THREE.Vector3;
  telemetry: SatelliteTelemetry;
}

function buildSpacecraftModel(def: SatelliteDefinition): THREE.Group {
  const root = new THREE.Group();
  const accent = new THREE.Color(def.color);

  const hullMat = new THREE.MeshStandardMaterial({
    color: '#dce4ee',
    metalness: 0.72,
    roughness: 0.28,
    emissive: accent,
    emissiveIntensity: 0.18,
  });
  const solarMat = new THREE.MeshStandardMaterial({
    color: '#1e3a6d',
    metalness: 0.45,
    roughness: 0.22,
    emissive: accent,
    emissiveIntensity: 0.35,
  });
  const beaconMat = new THREE.MeshBasicMaterial({
    color: accent.clone().multiplyScalar(1.6),
  });

  if (def.modelType === 'station') {
    // Truss + pressurized core + dual pairs of solar wings
    const truss = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0028, 0.0028), hullMat);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.016, 10), hullMat);
    core.rotation.x = Math.PI * 0.5;
    const panelGeo = new THREE.BoxGeometry(0.0055, 0.0008, 0.022);
    const offsets = [-0.014, -0.008, 0.008, 0.014];
    for (const x of offsets) {
      const panel = new THREE.Mesh(panelGeo, solarMat);
      panel.position.x = x;
      root.add(panel);
    }
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.0035, 10, 10), beaconMat);
    beacon.position.y = 0.004;
    root.add(truss, core, beacon);
  } else if (def.modelType === 'telescope') {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0042, 0.016, 12), hullMat);
    tube.rotation.z = Math.PI * 0.5;
    const wingGeo = new THREE.BoxGeometry(0.0045, 0.0008, 0.018);
    const wing = new THREE.Mesh(wingGeo, solarMat);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.0034, 10, 10), beaconMat);
    root.add(tube, wing, beacon);
  } else {
    const bus = new THREE.Mesh(new THREE.OctahedronGeometry(0.0048, 0), hullMat);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.0007, 0.005), solarMat);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 10, 10), beaconMat);
    root.add(bus, wing, beacon);
  }

  return root;
}

export class SatelliteSystem {
  public readonly group = new THREE.Group();
  public readonly hitMeshes: THREE.Mesh[] = [];
  private readonly hitToNorad = new Map<THREE.Object3D, number>();
  private readonly sats = new Map<number, TrackedSatState>();

  private selectedNoradId: number | null = null;
  private readonly nadirLine: THREE.Line;
  private readonly footprintGroup = new THREE.Group();
  private readonly footprintCapMesh: THREE.Mesh;
  private readonly footprintCapMat: THREE.ShaderMaterial;
  private readonly horizonRing: THREE.LineLoop;
  private readonly passRing: THREE.LineLoop;
  private readonly nadirDot: THREE.Mesh;
  private readonly groundTrackGroup = new THREE.Group();
  private readonly groundTrackFutureLine: THREE.Line;
  private readonly groundTrackPastLine: THREE.Line;
  private readonly groundTrackFutureAttr: THREE.BufferAttribute;
  private readonly groundTrackPastAttr: THREE.BufferAttribute;
  private readonly groundTrackCacheTimes = new Float64Array(GROUND_TRACK_MAX_CACHE_VERTS);
  private readonly groundTrackCachePos = new Float32Array(GROUND_TRACK_MAX_CACHE_VERTS * 3);
  private groundTrackCacheCount = 0;
  private groundTrackCacheStartMs = -Infinity;
  private groundTrackCacheEndMs = -Infinity;
  private groundTrackNoradId: number | null = null;
  private lastGroundTrackWallMs = -Infinity;
  private lastGroundTrackRadius = 0;
  private lastVisibleSimMs = Number.NaN;
  private lastVisibleWallMs = Number.NaN;

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpTrackVec = new THREE.Vector3();
  private readonly tmpFootPos = new THREE.Vector3();
  private readonly tmpPhysicalEq = new THREE.Vector3();
  private readonly tmpVelEq = new THREE.Vector3();
  private readonly tmpLookMat = new THREE.Matrix4();

  constructor() {
    this.group.name = 'SatelliteSystem';

    const hitGeo = new THREE.SphereGeometry(0.022, 10, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    for (const def of TRACKED_SATELLITES) {
      const orbit = orbitFromRecord(def.savedOrbit);
      const markerGroup = buildSpacecraftModel(def);
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      markerGroup.add(hitMesh);

      this.hitMeshes.push(hitMesh);
      this.hitToNorad.set(hitMesh, def.noradId);
      this.group.add(markerGroup);

      const orbitPosAttr = new THREE.BufferAttribute(new Float32Array(ORBIT_CURVE_MAX_VERTS * 3), 3);
      orbitPosAttr.setUsage(THREE.DynamicDrawUsage);
      const orbitGeo = new THREE.BufferGeometry();
      orbitGeo.setAttribute('position', orbitPosAttr);
      orbitGeo.setDrawRange(0, 0);
      const orbitMat = new THREE.LineBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: def.regime === 'GEO' ? 0.0 : 0.065,
        depthWrite: false,
      });
      const orbitLine = new THREE.Line(orbitGeo, orbitMat);
      orbitLine.visible = def.regime !== 'GEO';
      orbitLine.frustumCulled = false;
      this.group.add(orbitLine);

      const periodMin = orbit.near.no > 0 ? (2 * Math.PI) / orbit.near.no : 92.9;
      const inclinationDeg = THREE.MathUtils.radToDeg(orbit.near.inclo);

      this.sats.set(def.noradId, {
        def,
        orbit,
        tleSource: 'cached',
        tleEpochIso: def.savedOrbit.EPOCH,
        isValid: true,
        markerGroup,
        hitMesh,
        orbitLine,
        orbitPosAttr,
        lastOrbitBuildMs: -Infinity,
        lastOrbitWallMs: -Infinity,
        positionEq: new THREE.Vector3(1.07, 0, 0),
        telemetry: {
          noradId: def.noradId,
          name: def.name,
          shortName: def.shortName,
          agency: def.agency,
          regime: def.regime,
          color: def.color,
          description: def.description,
          lat: 0,
          lon: 0,
          altitudeKm: 420,
          velocityKms: 7.66,
          periodMin,
          inclinationDeg,
          inSunlight: true,
          tleSource: 'cached',
          tleEpochIso: def.savedOrbit.EPOCH,
          isRough: false,
        },
      });
    }

    // Nadir drop beam for the active selected satellite
    const nadirGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(0, 1, 0),
    ]);
    const nadirMat = new THREE.LineBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.nadirLine = new THREE.Line(nadirGeo, nadirMat);
    this.nadirLine.visible = false;
    this.nadirLine.frustumCulled = false;
    this.nadirLine.renderOrder = 9;
    this.group.add(this.nadirLine);

    // Physically scaled curved horizon visibility footprint (0° radio horizon + 10° clear-sky pass ring + translucent cap)
    this.footprintGroup.visible = false;
    this.footprintCapMat = new THREE.ShaderMaterial({
      vertexShader: FOOTPRINT_CAP_VERT,
      fragmentShader: FOOTPRINT_CAP_FRAG,
      uniforms: {
        uCapAngleRad: { value: 0.35 },
        uRadius: { value: 1.006 },
        uColor: { value: new THREE.Color('#38bdf8') },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.footprintCapMesh = new THREE.Mesh(buildSphericalCapParamGeometry(8, 96), this.footprintCapMat);
    this.footprintCapMesh.frustumCulled = false;
    this.footprintCapMesh.renderOrder = 6;

    const unitCircleGeo = buildUnitCircleGeometry(96);
    this.horizonRing = new THREE.LineLoop(
      unitCircleGeo,
      new THREE.LineBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
    );
    this.horizonRing.frustumCulled = false;
    this.horizonRing.renderOrder = 8;

    this.passRing = new THREE.LineLoop(
      unitCircleGeo,
      new THREE.LineBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    this.passRing.frustumCulled = false;
    this.passRing.renderOrder = 7;

    this.nadirDot = new THREE.Mesh(
      new THREE.RingGeometry(0.0065, 0.011, 24),
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    this.nadirDot.renderOrder = 9;

    this.footprintGroup.add(this.footprintCapMesh, this.passRing, this.horizonRing, this.nadirDot);
    this.group.add(this.footprintGroup);

    // Rotating Earth-fixed ground track (future +1 orbit ahead & past trailing wake)
    this.groundTrackGroup.visible = false;
    this.groundTrackFutureAttr = new THREE.BufferAttribute(
      new Float32Array(GROUND_TRACK_MAX_SLICE_VERTS * 3),
      3,
    );
    this.groundTrackFutureAttr.setUsage(THREE.DynamicDrawUsage);
    const futureGeo = new THREE.BufferGeometry();
    futureGeo.setAttribute('position', this.groundTrackFutureAttr);
    futureGeo.setDrawRange(0, 0);
    this.groundTrackFutureLine = new THREE.Line(
      futureGeo,
      new THREE.LineBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    );
    this.groundTrackFutureLine.frustumCulled = false;
    this.groundTrackFutureLine.renderOrder = 8;

    this.groundTrackPastAttr = new THREE.BufferAttribute(
      new Float32Array(GROUND_TRACK_MAX_SLICE_VERTS * 3),
      3,
    );
    this.groundTrackPastAttr.setUsage(THREE.DynamicDrawUsage);
    const pastGeo = new THREE.BufferGeometry();
    pastGeo.setAttribute('position', this.groundTrackPastAttr);
    pastGeo.setDrawRange(0, 0);
    this.groundTrackPastLine = new THREE.Line(
      pastGeo,
      new THREE.LineBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    this.groundTrackPastLine.frustumCulled = false;
    this.groundTrackPastLine.renderOrder = 7;

    this.groundTrackGroup.add(this.groundTrackPastLine, this.groundTrackFutureLine);
    this.group.add(this.groundTrackGroup);
  }

  /** Puts satellites on their live records. Returns how many were usable; the rest keep the orbit they are on. */
  public applyLiveOrbits(records: readonly OrbitRecord[]): number {
    let applied = 0;
    for (const record of records) {
      const noradId = record.NORAD_CAT_ID;
      const state = this.sats.get(noradId);
      if (!state) continue;
      try {
        const orbit = orbitFromRecord(record);
        const { near } = orbit;
        if (near.error !== 0) continue;
        if (!Number.isFinite(near.no) || near.no <= 0 || !Number.isFinite(near.inclo)) {
          continue;
        }
        const test = propagateOrbit(orbit, new Date());
        if (!test || !test.position || !test.velocity) continue;
        const { x, y, z } = test.position;
        const { x: vx, y: vy, z: vz } = test.velocity;
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          !Number.isFinite(z) ||
          !Number.isFinite(vx) ||
          !Number.isFinite(vy) ||
          !Number.isFinite(vz)
        ) {
          continue;
        }
        const radiusKm = Math.hypot(x, y, z);
        if (radiusKm < EARTH_RADIUS_KM * 0.9 || radiusKm > EARTH_RADIUS_KM * 100) {
          continue;
        }

        state.orbit = orbit;
        state.tleSource = 'live';
        state.tleEpochIso = record.EPOCH;
        state.telemetry.tleSource = 'live';
        state.telemetry.tleEpochIso = record.EPOCH;
        state.telemetry.periodMin = (2 * Math.PI) / near.no;
        state.telemetry.inclinationDeg = THREE.MathUtils.radToDeg(near.inclo);
        state.lastOrbitBuildMs = -Infinity;
        state.lastOrbitWallMs = -Infinity;
        if (noradId === this.groundTrackNoradId) {
          this.groundTrackNoradId = null;
          this.groundTrackCacheCount = 0;
        }
        applied++;
      } catch {
        // Keep the orbit it is on
      }
    }
    return applied;
  }

  /** The highlighted satellite. */
  public getSelected(): number | null {
    return this.selectedNoradId;
  }

  public setSelected(noradId: number | null): void {
    const selectionChanged = noradId !== this.selectedNoradId;
    this.selectedNoradId = noradId;
    if (selectionChanged) {
      this.groundTrackNoradId = null;
      this.groundTrackCacheCount = 0;
    }
    for (const [id, state] of this.sats.entries()) {
      const isSelected = id === noradId;
      const mat = state.orbitLine.material as THREE.LineBasicMaterial;
      state.orbitLine.visible = state.isValid && (isSelected || state.def.regime !== 'GEO');
      mat.opacity = isSelected ? 0.85 : state.def.regime === 'GEO' ? 0.0 : 0.065;
      if (isSelected) {
        (this.nadirLine.material as THREE.LineBasicMaterial).color.set(state.def.color);
        (this.horizonRing.material as THREE.LineBasicMaterial).color.set(state.def.color);
        (this.passRing.material as THREE.LineBasicMaterial).color.set(state.def.color);
        (this.nadirDot.material as THREE.MeshBasicMaterial).color.set(state.def.color);
        this.footprintCapMat.uniforms.uColor.value.set(state.def.color);
        (this.groundTrackFutureLine.material as THREE.LineBasicMaterial).color.set(state.def.color);
        (this.groundTrackPastLine.material as THREE.LineBasicMaterial).color.set(state.def.color);
      }
    }
  }

  public getVisibleHitMeshes(): THREE.Mesh[] {
    if (!this.group.visible) return [];
    const meshes: THREE.Mesh[] = [];
    for (const state of this.sats.values()) {
      if (state.isValid && state.markerGroup.visible) {
        meshes.push(state.hitMesh);
      }
    }
    return meshes;
  }

  public getNoradFromObject(obj: THREE.Object3D): number | null {
    return this.hitToNorad.get(obj) ?? null;
  }

  public getWorldPosition(noradId: number, target = new THREE.Vector3()): THREE.Vector3 | null {
    const state = this.sats.get(noradId);
    if (!state || !state.isValid) return null;
    return state.markerGroup.getWorldPosition(target);
  }

  public getTelemetryList(): SatelliteTelemetry[] {
    return Array.from(this.sats.values(), (s) => ({ ...s.telemetry }));
  }

  /** The orbit each satellite is on, live once synced and saved otherwise, for pass predictions. */
  public getPassSources(): SatellitePassSource[] {
    return Array.from(this.sats.values(), (s) => ({
      noradId: s.def.noradId,
      name: s.def.name,
      shortName: s.def.shortName,
      regime: s.def.regime,
      color: s.def.color,
      orbit: s.orbit,
      tleEpochIso: s.tleEpochIso,
    }));
  }

  private rebuildOrbitCurve(state: TrackedSatState, date: Date, wallNowMs: number): void {
    const periodMin = Math.min(state.telemetry.periodMin, 1440);
    const baseMs = date.getTime();
    const halfSpanMs = (periodMin * 0.55) * 60_000;
    const positions = state.orbitPosAttr.array as Float32Array;
    const sampleDate = new Date(0);
    let count = 0;

    for (let i = 0; i <= ORBIT_CURVE_STEPS; i++) {
      const frac = i / ORBIT_CURVE_STEPS;
      sampleDate.setTime(baseMs - halfSpanMs * 0.45 + frac * halfSpanMs * 2);
      const pv = propagateOrbit(state.orbit, sampleDate);
      if (
        !pv ||
        !pv.position ||
        !Number.isFinite(pv.position.x) ||
        !Number.isFinite(pv.position.y) ||
        !Number.isFinite(pv.position.z)
      ) {
        continue;
      }
      const v = eqjToThree(
        pv.position.x / EARTH_RADIUS_KM,
        pv.position.y / EARTH_RADIUS_KM,
        pv.position.z / EARTH_RADIUS_KM,
        this.tmpTrackVec,
      );
      if (v.length() < MIN_ORBIT_VISUAL_RADIUS) {
        v.setLength(MIN_ORBIT_VISUAL_RADIUS);
      }
      const offset = count * 3;
      positions[offset] = v.x;
      positions[offset + 1] = v.y;
      positions[offset + 2] = v.z;
      count++;
    }

    if (count >= 2) {
      state.orbitPosAttr.needsUpdate = true;
      state.orbitLine.geometry.setDrawRange(0, count);
      state.lastOrbitBuildMs = baseMs;
      state.lastOrbitWallMs = wallNowMs;
    }
  }

  public update(
    date: Date,
    sunDirectionEq: THREE.Vector3,
    cameraDistance: number,
    visible: boolean,
    footprintClearanceRadius = 1.006,
  ): void {
    this.group.visible = visible;

    const gmst = gstime(date);
    const nowMs = date.getTime();
    const wallNowMs = performance.now();
    const wallDtMs = Number.isFinite(this.lastVisibleWallMs)
      ? Math.max(0, wallNowMs - this.lastVisibleWallMs)
      : Infinity;
    const maxContinuousStepMs = Math.max(
      MIN_DISCRETE_JUMP_MS,
      wallDtMs * MAX_CONTINUOUS_TIME_SCALE,
    );
    const isDiscreteJump =
      Number.isFinite(this.lastVisibleSimMs) &&
      Math.abs(nowMs - this.lastVisibleSimMs) > maxContinuousStepMs;
    const scaleFactor = THREE.MathUtils.clamp((cameraDistance - 0.8) * 0.68, 0.48, 2.2);

    let selectedState: TrackedSatState | null = null;

    for (const state of this.sats.values()) {
      const pv = propagateOrbit(state.orbit, date);
      if (
        !pv ||
        !pv.position ||
        !pv.velocity ||
        !Number.isFinite(pv.position.x) ||
        !Number.isFinite(pv.position.y) ||
        !Number.isFinite(pv.position.z) ||
        !Number.isFinite(pv.velocity.x) ||
        !Number.isFinite(pv.velocity.y) ||
        !Number.isFinite(pv.velocity.z)
      ) {
        state.isValid = false;
        state.markerGroup.visible = false;
        state.orbitLine.visible = false;
        continue;
      }

      const posEci = pv.position;
      const velEci = pv.velocity;
      const gd = eciToGeodetic(posEci, gmst);

      const lat = degreesLat(gd.latitude);
      const lon = degreesLong(gd.longitude);
      const altitudeKm = gd.height;
      const velocityKms = Math.hypot(velEci.x, velEci.y, velEci.z);

      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        !Number.isFinite(altitudeKm) ||
        !Number.isFinite(velocityKms)
      ) {
        state.isValid = false;
        state.markerGroup.visible = false;
        state.orbitLine.visible = false;
        continue;
      }

      // Compute physical unclamped EQD position first for accurate LEO Earth-shadow eclipse telemetry
      eqjToThree(
        posEci.x / EARTH_RADIUS_KM,
        posEci.y / EARTH_RADIUS_KM,
        posEci.z / EARTH_RADIUS_KM,
        this.tmpPhysicalEq,
      );
      const inSunlight = isPointInEarthSunlight(this.tmpPhysicalEq, sunDirectionEq);

      state.positionEq.copy(this.tmpPhysicalEq);
      if (state.positionEq.length() < MIN_ORBIT_VISUAL_RADIUS) {
        state.positionEq.setLength(MIN_ORBIT_VISUAL_RADIUS);
      }

      state.isValid = true;
      state.telemetry.lat = lat;
      state.telemetry.lon = lon;
      state.telemetry.altitudeKm = altitudeKm;
      state.telemetry.velocityKms = velocityKms;
      state.telemetry.inSunlight = inSunlight;
      state.telemetry.isRough = isBeyondOrbitReach(nowMs, state.tleEpochIso);

      const isSelected = state.def.noradId === this.selectedNoradId;
      state.markerGroup.position.copy(state.positionEq);

      if (visible) {
        state.markerGroup.visible = true;
        state.orbitLine.visible = isSelected || state.def.regime !== 'GEO';

        // Orient spacecraft in local EQD space (nadir toward origin, up along orbital velocity)
        // to avoid world-+Y flips under axial tilt and over polar SSO passes.
        eqjToThree(velEci.x, velEci.y, velEci.z, this.tmpVelEq);
        if (this.tmpVelEq.lengthSq() > 1e-8) {
          this.tmpVelEq.normalize();
        } else {
          this.tmpVelEq.copy(UP_Y);
        }
        this.tmpLookMat.lookAt(ORIGIN, state.positionEq, this.tmpVelEq);
        state.markerGroup.quaternion.setFromRotationMatrix(this.tmpLookMat);
        state.markerGroup.scale.setScalar(scaleFactor * (isSelected ? 1.38 : 1.0));

        // Refresh orbit curve whenever simulation time drifts > 5 minutes, wall-clock throttled at 4 Hz
        const orbitSimStale = Math.abs(nowMs - state.lastOrbitBuildMs) > 300_000;
        const orbitFirstBuild = state.lastOrbitBuildMs === -Infinity;
        const orbitWallReady = wallNowMs - state.lastOrbitWallMs >= ORBIT_REBUILD_MIN_WALL_MS;
        if (orbitFirstBuild || (orbitSimStale && (isDiscreteJump || orbitWallReady))) {
          this.rebuildOrbitCurve(state, date, wallNowMs);
        }

        if (isSelected) selectedState = state;
      }
    }

    if (visible && selectedState) {
      this.nadirLine.visible = true;
      this.footprintGroup.visible = true;

      // Project nadir ground footprint along true geodetic sub-satellite (lat, lon) rotated by GMST
      // rather than geocentric normalize(positionEq) (~20 km mid-latitude accuracy improvement).
      latLonToVector3(
        selectedState.telemetry.lat,
        selectedState.telemetry.lon,
        1.0,
        this.tmpVec,
      )
        .normalize()
        .applyAxisAngle(UP_Y, gmst);
      this.tmpFootPos.copy(this.tmpVec).multiplyScalar(footprintClearanceRadius);
      const attr = this.nadirLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.setXYZ(0, selectedState.positionEq.x, selectedState.positionEq.y, selectedState.positionEq.z);
      attr.setXYZ(1, this.tmpFootPos.x, this.tmpFootPos.y, this.tmpFootPos.z);
      attr.needsUpdate = true;

      // Orient spherical footprint group toward nadir in local EQD space (immune to 23.44° axial tilt)
      this.footprintGroup.quaternion.setFromUnitVectors(LOCAL_Z, this.tmpVec);
      const fp = computeSatelliteFootprint(selectedState.telemetry.altitudeKm);
      const r = footprintClearanceRadius;

      const hCos = Math.cos(fp.horizonAngleRad);
      const hSin = Math.sin(fp.horizonAngleRad);
      this.horizonRing.position.set(0, 0, r * hCos);
      this.horizonRing.scale.set(r * hSin, r * hSin, 1);

      const showPassRing = fp.passAngleRad > 0.01;
      this.passRing.visible = showPassRing;
      if (showPassRing) {
        const pCos = Math.cos(fp.passAngleRad);
        const pSin = Math.sin(fp.passAngleRad);
        this.passRing.position.set(0, 0, r * pCos);
        this.passRing.scale.set(r * pSin, r * pSin, 1);
      }

      this.nadirDot.position.set(0, 0, r + 0.0005);
      this.nadirDot.scale.setScalar(THREE.MathUtils.clamp((cameraDistance - 1.0) * 0.45, 0.55, 1.5));

      this.footprintCapMat.uniforms.uCapAngleRad.value = fp.horizonAngleRad;
      this.footprintCapMat.uniforms.uRadius.value = r;

      // Rotating Earth-fixed ground track for LEO/SSO spacecraft (GEO stays anchored over one longitude)
      const showGroundTrack = selectedState.def.regime !== 'GEO';
      this.groundTrackGroup.visible = showGroundTrack;
      if (showGroundTrack) {
        this.groundTrackGroup.rotation.y = gmst;
        const periodMin = Math.min(selectedState.telemetry.periodMin, 240);
        const periodMs = periodMin * 60_000;
        const trackRadius = r + 0.0006;
        const targetPastStartMs = nowMs - periodMs * GROUND_TRACK_PAST_FRAC;
        const targetFutureEndMs = nowMs + periodMs * GROUND_TRACK_FUTURE_FRAC;
        const mustRebuild =
          this.groundTrackNoradId !== selectedState.def.noradId ||
          Math.abs(r - this.lastGroundTrackRadius) > 0.001 ||
          this.groundTrackCacheCount < 2;
        const outOfWindow =
          targetPastStartMs < this.groundTrackCacheStartMs ||
          targetFutureEndMs > this.groundTrackCacheEndMs;
        const trackWallReady = wallNowMs - this.lastGroundTrackWallMs >= GROUND_TRACK_REBUILD_MIN_WALL_MS;
        if (mustRebuild || (outOfWindow && (isDiscreteJump || trackWallReady))) {
          this.rebuildGroundTrackCache(selectedState, date, r, periodMin, wallNowMs);
        }
        this.updateGroundTrackSplit(
          nowMs,
          selectedState.telemetry.lat,
          selectedState.telemetry.lon,
          periodMs,
          trackRadius,
        );
      }
    } else {
      this.nadirLine.visible = false;
      this.footprintGroup.visible = false;
      this.groundTrackGroup.visible = false;
    }

    if (visible && Number.isFinite(nowMs) && Number.isFinite(wallNowMs)) {
      this.lastVisibleSimMs = nowMs;
      this.lastVisibleWallMs = wallNowMs;
    }
  }

  private rebuildGroundTrackCache(
    state: TrackedSatState,
    date: Date,
    clearanceRadius: number,
    periodMin: number,
    wallNowMs: number,
  ): void {
    const baseMs = date.getTime();
    const startMin = -(GROUND_TRACK_PAST_FRAC + GROUND_TRACK_BUFFER_FRAC) * periodMin;
    const endMin = (GROUND_TRACK_FUTURE_FRAC + GROUND_TRACK_BUFFER_FRAC) * periodMin;
    const spanMin = endMin - startMin;
    const trackRadius = clearanceRadius + 0.0006;
    const sampleDate = new Date(0);
    let count = 0;

    for (let i = 0; i <= GROUND_TRACK_CACHE_STEPS; i++) {
      const offsetMin = startMin + (i / GROUND_TRACK_CACHE_STEPS) * spanMin;
      const sampleMs = baseMs + offsetMin * 60_000;
      sampleDate.setTime(sampleMs);
      const pv = propagateOrbit(state.orbit, sampleDate);
      if (
        !pv ||
        !pv.position ||
        !Number.isFinite(pv.position.x) ||
        !Number.isFinite(pv.position.y) ||
        !Number.isFinite(pv.position.z)
      ) {
        continue;
      }
      const gmst = gstime(sampleDate);
      const gd = eciToGeodetic(pv.position, gmst);
      const lat = degreesLat(gd.latitude);
      const lon = degreesLong(gd.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      latLonToVector3(lat, lon, trackRadius, this.tmpTrackVec);
      this.groundTrackCacheTimes[count] = sampleMs;
      const offset = count * 3;
      this.groundTrackCachePos[offset] = this.tmpTrackVec.x;
      this.groundTrackCachePos[offset + 1] = this.tmpTrackVec.y;
      this.groundTrackCachePos[offset + 2] = this.tmpTrackVec.z;
      count++;
    }

    this.groundTrackCacheCount = count;
    this.groundTrackCacheStartMs = count > 0 ? this.groundTrackCacheTimes[0] : -Infinity;
    this.groundTrackCacheEndMs = count > 0 ? this.groundTrackCacheTimes[count - 1] : -Infinity;
    this.groundTrackNoradId = state.def.noradId;
    this.lastGroundTrackRadius = clearanceRadius;
    this.lastGroundTrackWallMs = wallNowMs;
  }

  private writeInterpolatedTrackVertex(
    dst: Float32Array,
    writeIdx: number,
    targetMs: number,
    trackRadius: number,
  ): void {
    const count = this.groundTrackCacheCount;
    const times = this.groundTrackCacheTimes;
    const pos = this.groundTrackCachePos;
    const dstOffset = writeIdx * 3;

    if (targetMs <= times[0]) {
      dst[dstOffset] = pos[0];
      dst[dstOffset + 1] = pos[1];
      dst[dstOffset + 2] = pos[2];
      return;
    }
    const lastIdx = count - 1;
    if (targetMs >= times[lastIdx]) {
      const srcOffset = lastIdx * 3;
      dst[dstOffset] = pos[srcOffset];
      dst[dstOffset + 1] = pos[srcOffset + 1];
      dst[dstOffset + 2] = pos[srcOffset + 2];
      return;
    }

    let lo = 0;
    let hi = lastIdx;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= targetMs) lo = mid;
      else hi = mid;
    }
    const t0 = times[lo];
    const t1 = times[hi];
    const alpha = t1 > t0 ? (targetMs - t0) / (t1 - t0) : 0;
    const i0 = lo * 3;
    const i1 = hi * 3;
    const x = pos[i0] + (pos[i1] - pos[i0]) * alpha;
    const y = pos[i0 + 1] + (pos[i1 + 1] - pos[i0 + 1]) * alpha;
    const z = pos[i0 + 2] + (pos[i1 + 2] - pos[i0 + 2]) * alpha;
    const len = Math.hypot(x, y, z);
    const scale = len > 1e-8 ? trackRadius / len : 1;
    dst[dstOffset] = x * scale;
    dst[dstOffset + 1] = y * scale;
    dst[dstOffset + 2] = z * scale;
  }

  private updateGroundTrackSplit(
    nowMs: number,
    lat: number,
    lon: number,
    periodMs: number,
    trackRadius: number,
  ): void {
    const count = this.groundTrackCacheCount;
    if (count < 2) {
      this.groundTrackPastLine.visible = false;
      this.groundTrackFutureLine.visible = false;
      this.groundTrackPastLine.geometry.setDrawRange(0, 0);
      this.groundTrackFutureLine.geometry.setDrawRange(0, 0);
      return;
    }

    if (nowMs < this.groundTrackCacheStartMs || nowMs > this.groundTrackCacheEndMs) {
      // Hold the last valid split during extreme throttled time-warp frames to prevent flicker.
      return;
    }

    latLonToVector3(lat, lon, trackRadius, this.tmpTrackVec);
    const nadirX = this.tmpTrackVec.x;
    const nadirY = this.tmpTrackVec.y;
    const nadirZ = this.tmpTrackVec.z;

    const times = this.groundTrackCacheTimes;
    const pos = this.groundTrackCachePos;
    const pastStartMs = Math.max(nowMs - periodMs * GROUND_TRACK_PAST_FRAC, this.groundTrackCacheStartMs);
    const futureEndMs = Math.min(nowMs + periodMs * GROUND_TRACK_FUTURE_FRAC, this.groundTrackCacheEndMs);

    // Past trailing wake: [interpolated(pastStartMs), ...cached in (pastStartMs, nowMs), exact nadir]
    const pastDst = this.groundTrackPastAttr.array as Float32Array;
    let pCount = 0;
    this.writeInterpolatedTrackVertex(pastDst, pCount++, pastStartMs, trackRadius);
    for (let i = 0; i < count; i++) {
      const t = times[i];
      if (t > pastStartMs && t < nowMs) {
        const s = i * 3;
        const d = pCount * 3;
        pastDst[d] = pos[s];
        pastDst[d + 1] = pos[s + 1];
        pastDst[d + 2] = pos[s + 2];
        pCount++;
      }
    }
    const pNadir = pCount * 3;
    pastDst[pNadir] = nadirX;
    pastDst[pNadir + 1] = nadirY;
    pastDst[pNadir + 2] = nadirZ;
    pCount++;

    this.groundTrackPastAttr.needsUpdate = true;
    this.groundTrackPastLine.geometry.setDrawRange(0, pCount);
    this.groundTrackPastLine.visible = pCount >= 2;

    // Future ground track: [exact nadir, ...cached in (nowMs, futureEndMs), interpolated(futureEndMs)]
    const futureDst = this.groundTrackFutureAttr.array as Float32Array;
    let fCount = 0;
    futureDst[0] = nadirX;
    futureDst[1] = nadirY;
    futureDst[2] = nadirZ;
    fCount++;
    for (let i = 0; i < count; i++) {
      const t = times[i];
      if (t > nowMs && t < futureEndMs) {
        const s = i * 3;
        const d = fCount * 3;
        futureDst[d] = pos[s];
        futureDst[d + 1] = pos[s + 1];
        futureDst[d + 2] = pos[s + 2];
        fCount++;
      }
    }
    this.writeInterpolatedTrackVertex(futureDst, fCount++, futureEndMs, trackRadius);

    this.groundTrackFutureAttr.needsUpdate = true;
    this.groundTrackFutureLine.geometry.setDrawRange(0, fCount);
    this.groundTrackFutureLine.visible = fCount >= 2;
  }

  public dispose(): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    for (const state of this.sats.values()) {
      disposedGeos.add(state.orbitLine.geometry);
      disposedMats.add(state.orbitLine.material as THREE.Material);
      state.markerGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          disposedGeos.add(child.geometry);
          if (Array.isArray(child.material)) {
            child.material.forEach((m) => disposedMats.add(m));
          } else {
            disposedMats.add(child.material);
          }
        }
      });
    }
    disposedGeos.add(this.nadirLine.geometry);
    disposedMats.add(this.nadirLine.material as THREE.Material);
    disposedGeos.add(this.footprintCapMesh.geometry);
    disposedMats.add(this.footprintCapMat);
    disposedGeos.add(this.horizonRing.geometry);
    disposedMats.add(this.horizonRing.material as THREE.Material);
    disposedGeos.add(this.passRing.geometry);
    disposedMats.add(this.passRing.material as THREE.Material);
    disposedGeos.add(this.nadirDot.geometry);
    disposedMats.add(this.nadirDot.material as THREE.Material);
    disposedGeos.add(this.groundTrackFutureLine.geometry);
    disposedMats.add(this.groundTrackFutureLine.material as THREE.Material);
    disposedGeos.add(this.groundTrackPastLine.geometry);
    disposedMats.add(this.groundTrackPastLine.material as THREE.Material);
    for (const geo of disposedGeos) geo.dispose();
    for (const mat of disposedMats) mat.dispose();
  }
}
