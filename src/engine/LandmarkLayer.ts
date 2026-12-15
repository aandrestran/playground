import * as THREE from 'three';
import { GLOBAL_LOCATIONS } from '@/data/locations';
import { latLonToVector3 } from './math/geo';
import type { GeoLocation, LocationCategory } from '@/types/terra';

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
  public readonly markerMeshes: THREE.Mesh[] = [];
  private readonly markerByMesh = new Map<THREE.Object3D, GeoLocation>();
  private readonly markerEntries: { mesh: THREE.Mesh; loc: GeoLocation }[] = [];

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

  private readonly sharedDotGeo: THREE.SphereGeometry;
  private readonly sharedMats: THREE.MeshBasicMaterial[] = [];
  private readonly tmpOutward = new THREE.Vector3();

  constructor() {
    this.group.name = 'LandmarkLayer';

    this.sharedDotGeo = new THREE.SphereGeometry(0.0046, 10, 10);
    const matCache = new Map<LocationCategory, THREE.MeshBasicMaterial>();
    for (const [cat, col] of Object.entries(CATEGORY_COLORS) as [LocationCategory, THREE.Color][]) {
      const m = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.85,
      });
      matCache.set(cat, m);
      this.sharedMats.push(m);
    }

    for (const loc of GLOBAL_LOCATIONS) {
      const mat = matCache.get(loc.category)!;
      const mesh = new THREE.Mesh(this.sharedDotGeo, mat);
      latLonToVector3(loc.lat, loc.lon, 1.0 + MARKER_SURFACE_CLEARANCE, mesh.position);
      mesh.userData = { locationId: loc.id };
      this.markerByMesh.set(mesh, loc);
      this.markerMeshes.push(mesh);
      this.markerEntries.push({ mesh, loc });
      this.group.add(mesh);
    }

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

    for (const { mesh, loc } of this.markerEntries) {
      const r = this.getSurfaceRadius(loc.lat, loc.lon) + MARKER_SURFACE_CLEARANCE;
      latLonToVector3(loc.lat, loc.lon, r, mesh.position);
    }

    if (this.pinVisible && this.pinCoords) {
      this.positionPinAt(this.pinCoords.lat, this.pinCoords.lon);
    }
  }

  public setLandmarksVisible(visible: boolean): void {
    for (const m of this.markerMeshes) {
      m.visible = visible;
    }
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

  public getVisibleMarkerMeshes(): THREE.Mesh[] {
    if (!this.group.visible) return [];
    return this.markerMeshes.filter((m) => m.visible);
  }

  public getLocationFromObject(obj: THREE.Object3D): GeoLocation | undefined {
    return this.markerByMesh.get(obj);
  }

  public update(elapsedSec: number, cameraDistance: number): void {
    // Keep landmark beacons crisp and unobtrusive across orbital zoom scales
    const dotScale = THREE.MathUtils.clamp((cameraDistance - 1.0) * 0.42, 0.35, 1.35);
    for (const m of this.markerMeshes) {
      m.scale.setScalar(dotScale);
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
    this.sharedDotGeo.dispose();
    for (const m of this.sharedMats) m.dispose();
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
