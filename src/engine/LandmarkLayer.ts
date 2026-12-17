import * as THREE from 'three';
import { GLOBAL_LOCATIONS } from '@/data/locations';
import { latLonToVector3 } from './math/geo';
import type { LocationCategory } from '@/types/terra';

const CATEGORY_COLORS: Record<LocationCategory, THREE.Color> = {
  city: new THREE.Color('#e2e8f0'),
  landmark: new THREE.Color('#fbbf24'),
  natural: new THREE.Color('#34d399'),
  spaceport: new THREE.Color('#38bdf8'),
  region: new THREE.Color('#a78bfa'),
  country: new THREE.Color('#f472b6'),
};

const LOCAL_Z = new THREE.Vector3(0, 0, 1);
const MARKER_SURFACE_CLEARANCE = 0.0048;
const PIN_SURFACE_CLEARANCE = 0.0025;

type LandHeightSampler = (latDeg: number, lonDeg: number) => number;

export class LandmarkLayer {
  public readonly group = new THREE.Group();
  public readonly markers = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.0046, 10, 10),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85 }),
    GLOBAL_LOCATIONS.length,
  );
  private readonly positions = GLOBAL_LOCATIONS.map(() => new THREE.Vector3());
  private readonly markerMatrix = new THREE.Matrix4();
  private dotScale = 1;

  // Precision animated target reticle for inspected/selected coordinates
  private readonly pinGroup = new THREE.Group();
  private readonly outerRing: THREE.Mesh;
  private readonly pulseRing: THREE.Mesh;
  private readonly coreDot: THREE.Mesh;
  private readonly stalkLine: THREE.Line;
  private pinVisible = false;
  private pinCoords: { lat: number; lon: number } | null = null;

  private terrainRelief = true;
  private displacementScale = 0.018;
  private sampleShapedLandHeight: LandHeightSampler = () => 0;

  private readonly tmpOutward = new THREE.Vector3();

  constructor() {
    this.group.name = 'LandmarkLayer';

    // A single instanced draw preserves per-category colors and a stable picking index.
    GLOBAL_LOCATIONS.forEach((loc, index) => this.markers.setColorAt(index, CATEGORY_COLORS[loc.category]));
    this.markers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.markers);

    // Build precision animated inspection reticle pin (local +Z points radially outward from Earth)
    const outerGeo = new THREE.RingGeometry(0.011, 0.0145, 40);
    const outerMat = new THREE.MeshBasicMaterial({
      color: '#f59e0b',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.outerRing = new THREE.Mesh(outerGeo, outerMat);

    const pulseGeo = new THREE.RingGeometry(0.015, 0.0175, 40);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: '#fde68a',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.pulseRing = new THREE.Mesh(pulseGeo, pulseMat);

    const dotGeo = new THREE.SphereGeometry(0.0042, 12, 12);
    const dotMat = new THREE.MeshBasicMaterial({ color: '#fffbeb' });
    this.coreDot = new THREE.Mesh(dotGeo, dotMat);

    const stalkGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 0.036),
    ]);
    const stalkMat = new THREE.LineBasicMaterial({
      color: '#f59e0b',
      transparent: true,
      opacity: 0.8,
    });
    this.stalkLine = new THREE.Line(stalkGeo, stalkMat);

    this.pinGroup.add(this.outerRing, this.pulseRing, this.coreDot, this.stalkLine);
    this.pinGroup.visible = false;
    this.pinGroup.renderOrder = 12;
    this.group.add(this.pinGroup);
    this.syncTerrainRelief(this.terrainRelief, this.displacementScale);
  }

  private getSurfaceRadius(latDeg: number, lonDeg: number): number {
    if (!this.terrainRelief || this.displacementScale <= 0) {
      return 1.0;
    }
    return 1.0 + this.sampleShapedLandHeight(latDeg, lonDeg) * this.displacementScale;
  }

  private positionPinAt(latDeg: number, lonDeg: number): void {
    const radius = this.getSurfaceRadius(latDeg, lonDeg) + PIN_SURFACE_CLEARANCE;
    latLonToVector3(latDeg, lonDeg, 1.0, this.tmpOutward).normalize();
    this.pinGroup.position.copy(this.tmpOutward).multiplyScalar(radius);
    // Orient entirely in Earth-local space so pin stays flush with the surface regardless of sidereal spin or axial tilt
    this.pinGroup.quaternion.setFromUnitVectors(LOCAL_Z, this.tmpOutward);
  }

  /**
   * Synchronizes landmark beacon and inspection pin altitudes with current 3D terrain displacement settings.
   */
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

    GLOBAL_LOCATIONS.forEach((loc, index) => {
      const r = this.getSurfaceRadius(loc.lat, loc.lon) + MARKER_SURFACE_CLEARANCE;
      latLonToVector3(loc.lat, loc.lon, r, this.positions[index]);
    });
    this.updateMarkerMatrices();

    if (this.pinVisible && this.pinCoords) {
      this.positionPinAt(this.pinCoords.lat, this.pinCoords.lon);
    }
  }

  private updateMarkerMatrices(): void {
    this.markerMatrix.makeScale(this.dotScale, this.dotScale, this.dotScale);
    this.positions.forEach((position, index) => {
      this.markers.setMatrixAt(index, this.markerMatrix.setPosition(position));
    });
    this.markers.instanceMatrix.needsUpdate = true;
    this.markers.boundingSphere = null;
  }

  public setLandmarksVisible(visible: boolean): void {
    this.markers.visible = visible;
  }

  /** Where the pin shows, or null when it is hidden. */
  public getPin(): { lat: number; lon: number } | null {
    return this.pinVisible && this.pinCoords ? { ...this.pinCoords } : null;
  }

  public setPin(latDeg: number, lonDeg: number): void {
    this.pinCoords = { lat: latDeg, lon: lonDeg };
    this.positionPinAt(latDeg, lonDeg);
    this.pinGroup.visible = true;
    this.pinVisible = true;
  }

  public clearPin(): void {
    this.pinGroup.visible = false;
    this.pinVisible = false;
    this.pinCoords = null;
  }

  public pick(raycaster: THREE.Raycaster, localCamera: THREE.Vector3, earthHitDist: number) {
    if (!this.group.visible || !this.markers.visible) return null;
    for (const hit of raycaster.intersectObject(this.markers, false)) {
      if (hit.distance > earthHitDist + 0.015) break;
      if (hit.instanceId === undefined) continue;
      const position = this.positions[hit.instanceId];
      // Ignore the far hemisphere even when a ray just grazes the globe.
      const normal = this.tmpOutward.copy(position).normalize();
      if (normal.dot(localCamera) - position.length() > -0.02) return GLOBAL_LOCATIONS[hit.instanceId];
    }
    return null;
  }

  public update(elapsedSec: number, cameraDistance: number): void {
    // Keep landmark beacons crisp and unobtrusive across orbital zoom scales
    const dotScale = THREE.MathUtils.clamp((cameraDistance - 1.0) * 0.42, 0.35, 1.35);
    if (this.markers.visible && Math.abs(dotScale - this.dotScale) > 1e-5) {
      this.dotScale = dotScale;
      this.updateMarkerMatrices();
    }

    if (this.pinVisible) {
      const pinScale = THREE.MathUtils.clamp((cameraDistance - 1.0) * 0.52, 0.4, 1.55);
      this.pinGroup.scale.setScalar(pinScale);

      const cycle = (elapsedSec * 0.85) % 1.0;
      const pulseScale = 1.0 + cycle * 1.45;
      this.pulseRing.scale.setScalar(pulseScale);
      (this.pulseRing.material as THREE.MeshBasicMaterial).opacity = (1.0 - cycle) * 0.65;
    }
  }

  public dispose(): void {
    this.markers.dispose();
    this.markers.geometry.dispose();
    this.markers.material.dispose();
    this.outerRing.geometry.dispose();
    (this.outerRing.material as THREE.Material).dispose();
    this.pulseRing.geometry.dispose();
    (this.pulseRing.material as THREE.Material).dispose();
    this.coreDot.geometry.dispose();
    (this.coreDot.material as THREE.Material).dispose();
    this.stalkLine.geometry.dispose();
    (this.stalkLine.material as THREE.Material).dispose();
  }
}
