import * as THREE from 'three';
import { GLOBAL_LOCATIONS } from '@/data/locations';
import { latLonToVector3 } from './math/geo';
import type { GeoLocation, LocationCategory } from '@/types/terra';

const CATEGORY_COLORS: Record<LocationCategory, THREE.Color> = {
  city: new THREE.Color('#e2e8f0'),
  landmark: new THREE.Color('#fbbf24'),
  natural: new THREE.Color('#34d399'),
  spaceport: new THREE.Color('#38bdf8'),
};

export class LandmarkLayer {
  public readonly group = new THREE.Group();
  public readonly markerMeshes: THREE.Mesh[] = [];
  private readonly markerByMesh = new Map<THREE.Object3D, GeoLocation>();

  // Precision animated target reticle for inspected/selected coordinates
  private readonly pinGroup = new THREE.Group();
  private readonly outerRing: THREE.Mesh;
  private readonly pulseRing: THREE.Mesh;
  private readonly coreDot: THREE.Mesh;
  private readonly stalkLine: THREE.Line;
  private pinVisible = false;

  private readonly sharedDotGeo: THREE.SphereGeometry;
  private readonly sharedMats: THREE.MeshBasicMaterial[] = [];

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
      latLonToVector3(loc.lat, loc.lon, 1.0055, mesh.position);
      mesh.userData = { locationId: loc.id };
      this.markerByMesh.set(mesh, loc);
      this.markerMeshes.push(mesh);
      this.group.add(mesh);
    }

    // Build precision animated inspection reticle pin (aligned along +Z, oriented by lookAt)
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

  public setLandmarksVisible(visible: boolean): void {
    for (const m of this.markerMeshes) {
      m.visible = visible;
    }
  }

  public setPin(latDeg: number, lonDeg: number): void {
    const pos = latLonToVector3(latDeg, lonDeg, 1.0075);
    this.pinGroup.position.copy(pos);
    this.pinGroup.lookAt(pos.clone().multiplyScalar(2));
    this.pinGroup.visible = true;
    this.pinVisible = true;
  }

  public clearPin(): void {
    this.pinGroup.visible = false;
    this.pinVisible = false;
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
