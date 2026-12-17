import * as THREE from 'three';
import {
  EARTH_RADIUS_KM,
  degreesToCompass,
  haversineDistanceKm,
  initialBearingDeg,
  latLonToVector3,
  slerpGreatCirclePoints,
} from './math/geo';
import type { MeasurementEndpoint, MeasurementTelemetry } from '@/types/terra';

const LOCAL_Z = new THREE.Vector3(0, 0, 1);
const PIN_CLEARANCE = 0.0038;
const COMMERCIAL_JET_KMH = 880;
// Project ISS ~7.66 km/s orbital speed at ~420 km altitude down to Earth's surface ground track (~7.19 km/s)
const ISS_GROUND_TRACK_KMS = (7.66 * EARTH_RADIUS_KM) / (EARTH_RADIUS_KM + 420);

type LandHeightSampler = (latDeg: number, lonDeg: number) => number;

function buildEndpointPin(colorHex: string): THREE.Group {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.0095, 0.013, 32),
    new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }),
  );
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.0042, 12, 12),
    new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  );
  g.add(ring, dot);
  g.renderOrder = 15;
  return g;
}

export class MeasurementLayer {
  public readonly group = new THREE.Group();
  private readonly startPin: THREE.Group;
  private readonly endPin: THREE.Group;
  private readonly arcLine: THREE.Line;
  private readonly pulseDot: THREE.Mesh;

  private start: MeasurementEndpoint | null = null;
  private end: MeasurementEndpoint | null = null;
  private arcPoints: THREE.Vector3[] = [];
  private telemetry: MeasurementTelemetry | null = null;

  private terrainRelief = true;
  private displacementScale = 0.018;
  private sampleShapedLandHeight: LandHeightSampler = () => 0;
  private readonly tmpOutward = new THREE.Vector3();

  constructor() {
    this.group.name = 'MeasurementLayer';

    this.startPin = buildEndpointPin('#38bdf8');
    this.endPin = buildEndpointPin('#34d399');
    this.startPin.visible = false;
    this.endPin.visible = false;

    const arcGeo = new THREE.BufferGeometry();
    const arcMat = new THREE.LineBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.arcLine = new THREE.Line(arcGeo, arcMat);
    this.arcLine.visible = false;
    this.arcLine.frustumCulled = false;
    this.arcLine.renderOrder = 14;

    this.pulseDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0052, 12, 12),
      new THREE.MeshBasicMaterial({ color: '#e0f2fe' }),
    );
    this.pulseDot.visible = false;
    this.pulseDot.renderOrder = 16;

    this.group.add(this.startPin, this.endPin, this.arcLine, this.pulseDot);
  }

  private getSurfaceRadius(latDeg: number, lonDeg: number): number {
    if (!this.terrainRelief || this.displacementScale <= 0) return 1.0;
    return 1.0 + this.sampleShapedLandHeight(latDeg, lonDeg) * this.displacementScale;
  }

  private positionPin(pin: THREE.Group, latDeg: number, lonDeg: number): void {
    const r = this.getSurfaceRadius(latDeg, lonDeg) + PIN_CLEARANCE;
    latLonToVector3(latDeg, lonDeg, 1.0, this.tmpOutward).normalize();
    pin.position.copy(this.tmpOutward).multiplyScalar(r);
    pin.quaternion.setFromUnitVectors(LOCAL_Z, this.tmpOutward);
  }

  private rebuildGeometry(): void {
    if (!this.start) {
      this.startPin.visible = false;
      this.endPin.visible = false;
      this.arcLine.visible = false;
      this.pulseDot.visible = false;
      this.arcPoints = [];
      this.telemetry = null;
      return;
    }

    this.positionPin(this.startPin, this.start.lat, this.start.lon);
    this.startPin.visible = true;

    if (!this.end) {
      this.endPin.visible = false;
      this.arcLine.visible = false;
      this.pulseDot.visible = false;
      this.arcPoints = [];
      this.telemetry = {
        start: this.start,
        end: null,
        distanceKm: null,
        distanceMi: null,
        distanceNm: null,
        initialBearingDeg: null,
        bearingCompass: null,
        jetFlightHours: null,
        issTransitMin: null,
      };
      return;
    }

    this.positionPin(this.endPin, this.end.lat, this.end.lon);
    this.endPin.visible = true;

    const effectiveDisp = this.terrainRelief ? this.displacementScale : 0;
    const baseClearance = 1.006 + effectiveDisp;
    const startRadius = this.startPin.position.length();
    const endRadius = this.endPin.position.length();
    this.arcPoints = slerpGreatCirclePoints(
      this.start.lat,
      this.start.lon,
      this.end.lat,
      this.end.lon,
      96,
      baseClearance,
      startRadius,
      endRadius,
    );

    this.arcLine.geometry.dispose();
    this.arcLine.geometry = new THREE.BufferGeometry().setFromPoints(this.arcPoints);
    this.arcLine.visible = true;
    this.pulseDot.visible = true;

    const distKm = haversineDistanceKm(this.start.lat, this.start.lon, this.end.lat, this.end.lon);
    const bearing = initialBearingDeg(this.start.lat, this.start.lon, this.end.lat, this.end.lon);
    this.telemetry = {
      start: this.start,
      end: this.end,
      distanceKm: distKm,
      distanceMi: distKm * 0.621371,
      distanceNm: distKm * 0.539957,
      initialBearingDeg: bearing,
      bearingCompass: degreesToCompass(bearing),
      jetFlightHours: distKm / COMMERCIAL_JET_KMH,
      issTransitMin: distKm / ISS_GROUND_TRACK_KMS / 60,
    };
  }

  /** The placed points: none, the start, or the start and the end. */
  public getEndpoints(): MeasurementEndpoint[] {
    if (!this.start) return [];
    return this.end ? [{ ...this.start }, { ...this.end }] : [{ ...this.start }];
  }

  public setStart(endpoint: MeasurementEndpoint): void {
    this.start = { ...endpoint };
    this.end = null;
    this.rebuildGeometry();
  }

  public setEnd(endpoint: MeasurementEndpoint): void {
    if (!this.start) {
      this.setStart(endpoint);
      return;
    }
    this.end = { ...endpoint };
    this.rebuildGeometry();
  }

  public clear(): void {
    this.start = null;
    this.end = null;
    this.rebuildGeometry();
  }

  public getTelemetry(): MeasurementTelemetry | null {
    if (!this.telemetry) return null;
    return {
      ...this.telemetry,
      start: { ...this.telemetry.start },
      end: this.telemetry.end ? { ...this.telemetry.end } : null,
    };
  }

  public syncTerrainRelief(
    terrainRelief: boolean,
    displacementScale: number,
    sampleShapedLandHeight?: LandHeightSampler,
  ): void {
    this.terrainRelief = terrainRelief;
    this.displacementScale = displacementScale;
    if (sampleShapedLandHeight) {
      this.sampleShapedLandHeight = sampleShapedLandHeight;
    }
    if (this.start) {
      this.rebuildGeometry();
    }
  }

  public update(elapsedSec: number, cameraDistance: number): void {
    const scale = THREE.MathUtils.clamp((cameraDistance - 1.0) * 0.46, 0.38, 1.45);
    if (this.startPin.visible) this.startPin.scale.setScalar(scale);
    if (this.endPin.visible) this.endPin.scale.setScalar(scale);

    if (this.pulseDot.visible && this.arcPoints.length >= 2) {
      const t = (elapsedSec * 0.28) % 1.0;
      const fIdx = t * (this.arcPoints.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(this.arcPoints.length - 1, i0 + 1);
      const frac = fIdx - i0;
      this.pulseDot.position.lerpVectors(this.arcPoints[i0], this.arcPoints[i1], frac);
      this.pulseDot.scale.setScalar(scale);
    }
  }

  public dispose(): void {
    for (const pin of [this.startPin, this.endPin]) {
      pin.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
          else child.material.dispose();
        }
      });
    }
    this.arcLine.geometry.dispose();
    (this.arcLine.material as THREE.Material).dispose();
    this.pulseDot.geometry.dispose();
    (this.pulseDot.material as THREE.Material).dispose();
  }
}
