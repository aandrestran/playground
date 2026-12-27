import * as THREE from 'three';
import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  gstime,
  propagate,
  twoline2satrec,
  type SatRec,
} from 'satellite.js';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { EARTH_RADIUS_KM, eqjToThree, latLonToVector3 } from './math/geo';
import type { SatelliteDefinition, SatelliteTelemetry } from '@/types/terra';
import type { TleRecord } from '@/services/tleService';
import type { SatellitePassSource } from './satellitePasses';

const MIN_ORBIT_VISUAL_RADIUS = 1.066;
const ORIGIN = new THREE.Vector3(0, 0, 0);
const UP_Y = new THREE.Vector3(0, 1, 0);
const LOCAL_Z = new THREE.Vector3(0, 0, 1);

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
  satrec: SatRec;
  tleSource: 'live' | 'cached';
  tleEpochIso: string;
  isValid: boolean;
  markerGroup: THREE.Group;
  hitMesh: THREE.Mesh;
  orbitLine: THREE.Line;
  lastOrbitBuildMs: number;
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
  private readonly footprintRing: THREE.Mesh;

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpFootPos = new THREE.Vector3();
  private readonly tmpPhysicalEq = new THREE.Vector3();
  private readonly tmpVelEq = new THREE.Vector3();
  private readonly tmpLookMat = new THREE.Matrix4();

  constructor() {
    this.group.name = 'SatelliteSystem';

    const hitGeo = new THREE.SphereGeometry(0.022, 10, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    for (const def of TRACKED_SATELLITES) {
      const satrec = twoline2satrec(def.fallbackTle.line1, def.fallbackTle.line2);
      const markerGroup = buildSpacecraftModel(def);
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      markerGroup.add(hitMesh);

      this.hitMeshes.push(hitMesh);
      this.hitToNorad.set(hitMesh, def.noradId);
      this.group.add(markerGroup);

      const orbitGeo = new THREE.BufferGeometry();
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

      const periodMin = satrec.no > 0 ? (2 * Math.PI) / satrec.no : 92.9;
      const inclinationDeg = THREE.MathUtils.radToDeg(satrec.inclo);

      this.sats.set(def.noradId, {
        def,
        satrec,
        tleSource: 'cached',
        tleEpochIso: def.fallbackTle.epochIso,
        isValid: true,
        markerGroup,
        hitMesh,
        orbitLine,
        lastOrbitBuildMs: -Infinity,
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
          tleEpochIso: def.fallbackTle.epochIso,
        },
      });
    }

    // Nadir drop beam + ground footprint ring for the active selected satellite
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
    this.group.add(this.nadirLine);

    const fpGeo = new THREE.RingGeometry(0.022, 0.027, 48);
    const fpMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.footprintRing = new THREE.Mesh(fpGeo, fpMat);
    this.footprintRing.visible = false;
    this.group.add(this.footprintRing);
  }

  public applyLiveTles(records: Map<number, TleRecord>): number {
    let applied = 0;
    for (const [noradId, rec] of records.entries()) {
      const state = this.sats.get(noradId);
      if (!state) continue;
      try {
        const satrec = twoline2satrec(rec.line1, rec.line2);
        if (satrec.error !== 0) continue;
        const parsedSatNum = Number.parseInt(String(satrec.satnum).trim(), 10);
        if (parsedSatNum !== noradId) continue;
        if (!Number.isFinite(satrec.no) || satrec.no <= 0 || !Number.isFinite(satrec.inclo)) {
          continue;
        }
        const test = propagate(satrec, new Date());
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

        state.satrec = satrec;
        state.tleSource = 'live';
        state.tleEpochIso = rec.epochIso;
        state.telemetry.tleSource = 'live';
        state.telemetry.tleEpochIso = rec.epochIso;
        state.telemetry.periodMin = (2 * Math.PI) / satrec.no;
        state.telemetry.inclinationDeg = THREE.MathUtils.radToDeg(satrec.inclo);
        state.lastOrbitBuildMs = -Infinity;
        applied++;
      } catch {
        // Keep bundled verified fallback TLE
      }
    }
    return applied;
  }

  /** The highlighted satellite. */
  public getSelected(): number | null {
    return this.selectedNoradId;
  }

  public setSelected(noradId: number | null): void {
    this.selectedNoradId = noradId;
    for (const [id, state] of this.sats.entries()) {
      const isSelected = id === noradId;
      const mat = state.orbitLine.material as THREE.LineBasicMaterial;
      state.orbitLine.visible = state.isValid && (isSelected || state.def.regime !== 'GEO');
      mat.opacity = isSelected ? 0.85 : state.def.regime === 'GEO' ? 0.0 : 0.065;
      if (isSelected) {
        (this.nadirLine.material as THREE.LineBasicMaterial).color.set(state.def.color);
        (this.footprintRing.material as THREE.MeshBasicMaterial).color.set(state.def.color);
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

  /** Active orbital elements (live TLEs once synced, fallback TLEs otherwise) for pass predictions. */
  public getPassSources(): SatellitePassSource[] {
    return Array.from(this.sats.values(), (s) => ({
      noradId: s.def.noradId,
      name: s.def.name,
      shortName: s.def.shortName,
      regime: s.def.regime,
      color: s.def.color,
      satrec: s.satrec,
      tleEpochIso: s.tleEpochIso,
    }));
  }

  private rebuildOrbitCurve(state: TrackedSatState, date: Date): void {
    const periodMin = Math.min(state.telemetry.periodMin, 1440);
    const steps = 128;
    const points: THREE.Vector3[] = [];
    const baseMs = date.getTime();
    const halfSpanMs = (periodMin * 0.55) * 60_000;

    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const sampleDate = new Date(baseMs - halfSpanMs * 0.45 + frac * halfSpanMs * 2);
      const pv = propagate(state.satrec, sampleDate);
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
      );
      if (v.length() < MIN_ORBIT_VISUAL_RADIUS) {
        v.setLength(MIN_ORBIT_VISUAL_RADIUS);
      }
      points.push(v);
    }

    if (points.length >= 2) {
      state.orbitLine.geometry.dispose();
      state.orbitLine.geometry = new THREE.BufferGeometry().setFromPoints(points);
      state.lastOrbitBuildMs = baseMs;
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
    const scaleFactor = THREE.MathUtils.clamp((cameraDistance - 0.8) * 0.68, 0.48, 2.2);

    let selectedState: TrackedSatState | null = null;

    for (const state of this.sats.values()) {
      const pv = propagate(state.satrec, date);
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

        // Refresh orbit curve whenever simulation time jumps > 5 minutes
        if (Math.abs(nowMs - state.lastOrbitBuildMs) > 300_000) {
          this.rebuildOrbitCurve(state, date);
        }

        if (isSelected) selectedState = state;
      }
    }

    if (visible && selectedState) {
      this.nadirLine.visible = true;
      this.footprintRing.visible = true;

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

      this.footprintRing.position.copy(this.tmpFootPos);
      // Pure local-space orientation so ring stays tangent to Earth under the 23.44° axial tilt group
      this.footprintRing.quaternion.setFromUnitVectors(LOCAL_Z, this.tmpVec);
      const fpScale = THREE.MathUtils.clamp(selectedState.telemetry.altitudeKm / 420, 0.8, 3.2);
      this.footprintRing.scale.setScalar(fpScale);
    } else {
      this.nadirLine.visible = false;
      this.footprintRing.visible = false;
    }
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
    disposedGeos.add(this.footprintRing.geometry);
    disposedMats.add(this.footprintRing.material as THREE.Material);
    for (const geo of disposedGeos) geo.dispose();
    for (const mat of disposedMats) mat.dispose();
  }
}
