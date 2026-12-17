import * as THREE from 'three';
import { latLonToVector3 } from './math/geo';
import { classifyMagnitudeTier } from '@/services/planetaryEventsService';
import type {
  LiveEarthquake,
  LiveNaturalEvent,
  NaturalEventCategory,
  PlanetaryEventSelection,
} from '@/types/terra';

const LOCAL_Z = new THREE.Vector3(0, 0, 1);
const EVENT_SURFACE_CLEARANCE = 0.0056;

type LandHeightSampler = (latDeg: number, lonDeg: number) => number;

interface QuakeVisual {
  event: LiveEarthquake;
  root: THREE.Group;
  hitMesh: THREE.Mesh;
  pulseRing: THREE.Mesh;
  pulseMat: THREE.MeshBasicMaterial;
  baseScale: number;
  pulseSpeed: number;
  phase: number;
}

interface NaturalVisual {
  event: LiveNaturalEvent;
  root: THREE.Group;
  hitMesh: THREE.Mesh;
  ringMesh: THREE.Mesh | null;
  phase: number;
}

export interface EventLayerVisibility {
  earthquakes: boolean;
  naturalEvents: boolean;
  wildfires: boolean;
}

const QUAKE_COLORS = {
  minor: '#f59e0b',
  moderate: '#f97316',
  strong: '#ef4444',
} as const;

const NATURAL_COLORS: Record<NaturalEventCategory, string> = {
  volcanoes: '#fb7185',
  severeStorms: '#38bdf8',
  wildfires: '#fb923c',
  seaLakeIce: '#7dd3fc',
};

export class PlanetaryEventsLayer {
  public readonly group = new THREE.Group();
  private readonly quakesGroup = new THREE.Group();
  private readonly naturalGroup = new THREE.Group();
  private readonly wildfiresGroup = new THREE.Group();

  private readonly hitToEvent = new Map<THREE.Object3D, PlanetaryEventSelection>();
  private quakeVisuals: QuakeVisual[] = [];
  private naturalVisuals: NaturalVisual[] = [];

  private visibility: EventLayerVisibility = {
    earthquakes: true,
    naturalEvents: true,
    wildfires: false,
  };

  private terrainRelief = true;
  private displacementScale = 0.018;
  private sampleShapedLandHeight: LandHeightSampler = () => 0;

  // Shared lightweight geometries
  private readonly hitSphereGeo = new THREE.SphereGeometry(0.014, 8, 8);
  private readonly hitMat = new THREE.MeshBasicMaterial({ visible: false });
  private readonly quakeDotGeo = new THREE.CircleGeometry(0.0052, 16);
  private readonly quakeRingGeo = new THREE.RingGeometry(0.0085, 0.0112, 28);
  private readonly volcanoGeo = new THREE.OctahedronGeometry(0.0068, 0);
  private readonly stormRingGeo = new THREE.RingGeometry(0.011, 0.0145, 24, 1, 0, Math.PI * 1.45);
  private readonly stormInnerGeo = new THREE.CircleGeometry(0.0044, 14);
  private readonly wildfireGeo = new THREE.CircleGeometry(0.0042, 12);

  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly tmpOutward = new THREE.Vector3();

  constructor() {
    this.group.name = 'PlanetaryEventsLayer';
    this.quakesGroup.name = 'UsgsEarthquakes';
    this.naturalGroup.name = 'NasaEonetNaturalEvents';
    this.wildfiresGroup.name = 'NasaEonetWildfires';
    this.wildfiresGroup.visible = false;
    this.group.add(this.quakesGroup, this.naturalGroup, this.wildfiresGroup);
  }

  private getSurfaceRadius(latDeg: number, lonDeg: number): number {
    if (!this.terrainRelief || this.displacementScale <= 0) return 1.0;
    return 1.0 + this.sampleShapedLandHeight(latDeg, lonDeg) * this.displacementScale;
  }

  private positionLocalTangent(obj: THREE.Object3D, latDeg: number, lonDeg: number): void {
    const r = this.getSurfaceRadius(latDeg, lonDeg) + EVENT_SURFACE_CLEARANCE;
    latLonToVector3(latDeg, lonDeg, 1.0, this.tmpOutward).normalize();
    obj.position.copy(this.tmpOutward).multiplyScalar(r);
    obj.quaternion.setFromUnitVectors(LOCAL_Z, this.tmpOutward);
  }

  private clearDynamicVisuals(): void {
    this.hitToEvent.clear();
    for (const q of this.quakeVisuals) {
      this.quakesGroup.remove(q.root);
    }
    for (const n of this.naturalVisuals) {
      n.root.parent?.remove(n.root);
    }
    this.quakeVisuals = [];
    this.naturalVisuals = [];
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.length = 0;
  }

  public setData(earthquakes: readonly LiveEarthquake[], naturalEvents: readonly LiveNaturalEvent[]): void {
    this.clearDynamicVisuals();

    // Shared core materials per earthquake severity tier
    const tierCoreMats = {
      minor: new THREE.MeshBasicMaterial({
        color: QUAKE_COLORS.minor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      }),
      moderate: new THREE.MeshBasicMaterial({
        color: QUAKE_COLORS.moderate,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      }),
      strong: new THREE.MeshBasicMaterial({
        color: QUAKE_COLORS.strong,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.98,
        depthWrite: false,
      }),
    };
    this.ownedMaterials.push(tierCoreMats.minor, tierCoreMats.moderate, tierCoreMats.strong);

    earthquakes.forEach((eq, idx) => {
      const tier = classifyMagnitudeTier(eq.mag);
      const root = new THREE.Group();
      root.renderOrder = 10;

      const core = new THREE.Mesh(this.quakeDotGeo, tierCoreMats[tier]);
      const pulseMat = new THREE.MeshBasicMaterial({
        color: QUAKE_COLORS[tier],
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      this.ownedMaterials.push(pulseMat);

      const pulseRing = new THREE.Mesh(this.quakeRingGeo, pulseMat);
      const hitMesh = new THREE.Mesh(this.hitSphereGeo, this.hitMat);
      root.add(core, pulseRing, hitMesh);

      this.positionLocalTangent(root, eq.lat, eq.lon);
      this.quakesGroup.add(root);
      this.hitToEvent.set(hitMesh, { kind: 'earthquake', event: eq });

      const baseScale = THREE.MathUtils.clamp(0.7 + (eq.mag - 2.5) * 0.28, 0.7, 2.0);
      const pulseSpeed = tier === 'strong' ? 0.88 : tier === 'moderate' ? 0.65 : 0.48;
      this.quakeVisuals.push({
        event: eq,
        root,
        hitMesh,
        pulseRing,
        pulseMat,
        baseScale,
        pulseSpeed,
        phase: (idx * 0.173) % 1.0,
      });
    });

    // Shared natural-event materials per category
    const catMats = new Map<NaturalEventCategory, THREE.MeshBasicMaterial>();
    for (const [cat, hex] of Object.entries(NATURAL_COLORS) as [NaturalEventCategory, string][]) {
      const m = new THREE.MeshBasicMaterial({
        color: hex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: cat === 'wildfires' ? 0.78 : 0.92,
        depthWrite: false,
      });
      catMats.set(cat, m);
      this.ownedMaterials.push(m);
    }

    naturalEvents.forEach((ev, idx) => {
      const root = new THREE.Group();
      root.renderOrder = 11;
      const mat = catMats.get(ev.category)!;
      let ringMesh: THREE.Mesh | null = null;

      if (ev.category === 'severeStorms') {
        const inner = new THREE.Mesh(this.stormInnerGeo, mat);
        const arcA = new THREE.Mesh(this.stormRingGeo, mat);
        const arcB = new THREE.Mesh(this.stormRingGeo, mat);
        arcB.rotation.z = Math.PI;
        ringMesh = new THREE.Mesh(this.stormRingGeo, mat);
        ringMesh.scale.setScalar(1.38);
        root.add(inner, arcA, arcB, ringMesh);
      } else if (ev.category === 'volcanoes' || ev.category === 'seaLakeIce') {
        const diamond = new THREE.Mesh(this.volcanoGeo, mat);
        diamond.position.z = 0.0025;
        ringMesh = new THREE.Mesh(this.quakeRingGeo, mat);
        root.add(diamond, ringMesh);
      } else {
        const ember = new THREE.Mesh(this.wildfireGeo, mat);
        root.add(ember);
      }

      const hitMesh = new THREE.Mesh(this.hitSphereGeo, this.hitMat);
      root.add(hitMesh);

      this.positionLocalTangent(root, ev.lat, ev.lon);
      if (ev.category === 'wildfires') {
        this.wildfiresGroup.add(root);
      } else {
        this.naturalGroup.add(root);
      }
      this.hitToEvent.set(hitMesh, { kind: 'natural', event: ev });

      this.naturalVisuals.push({
        event: ev,
        root,
        hitMesh,
        ringMesh,
        phase: (idx * 0.29) % 1.0,
      });
    });

    this.applyVisibility();
  }

  public getVisibility(): EventLayerVisibility {
    return { ...this.visibility };
  }

  public setVisibility(vis: EventLayerVisibility): void {
    this.visibility = { ...vis };
    this.applyVisibility();
  }

  private applyVisibility(): void {
    this.quakesGroup.visible = this.visibility.earthquakes;
    this.naturalGroup.visible = this.visibility.naturalEvents;
    this.wildfiresGroup.visible = this.visibility.wildfires;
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

    for (const q of this.quakeVisuals) {
      this.positionLocalTangent(q.root, q.event.lat, q.event.lon);
    }
    for (const n of this.naturalVisuals) {
      this.positionLocalTangent(n.root, n.event.lat, n.event.lon);
    }
  }

  public getVisibleHitMeshes(): THREE.Object3D[] {
    const meshes: THREE.Object3D[] = [];
    if (this.visibility.earthquakes) {
      for (const q of this.quakeVisuals) meshes.push(q.hitMesh);
    }
    for (const n of this.naturalVisuals) {
      const isFire = n.event.category === 'wildfires';
      if ((isFire && this.visibility.wildfires) || (!isFire && this.visibility.naturalEvents)) {
        meshes.push(n.hitMesh);
      }
    }
    return meshes;
  }

  public getEventFromObject(obj: THREE.Object3D): PlanetaryEventSelection | undefined {
    return this.hitToEvent.get(obj);
  }

  public update(elapsedSec: number, cameraDistance: number): void {
    const zoomScale = THREE.MathUtils.clamp((cameraDistance - 1.0) * 0.45, 0.36, 1.35);

    if (this.visibility.earthquakes) {
      for (const q of this.quakeVisuals) {
        q.root.scale.setScalar(zoomScale * q.baseScale);
        const cycle = (elapsedSec * q.pulseSpeed + q.phase) % 1.0;
        q.pulseRing.scale.setScalar(1.0 + cycle * 1.9);
        q.pulseMat.opacity = (1.0 - cycle) * 0.72;
      }
    }

    if (this.visibility.naturalEvents || this.visibility.wildfires) {
      for (const n of this.naturalVisuals) {
        const isFire = n.event.category === 'wildfires';
        if (isFire && !this.visibility.wildfires) continue;
        if (!isFire && !this.visibility.naturalEvents) continue;

        n.root.scale.setScalar(zoomScale * (isFire ? 0.85 : 1.05));
        if (n.ringMesh) {
          if (n.event.category === 'severeStorms') {
            n.ringMesh.rotation.z = elapsedSec * 0.85 + n.phase * 6.283;
          } else {
            const pulse = 1.0 + 0.22 * Math.sin(elapsedSec * 2.4 + n.phase * 6.283);
            n.ringMesh.scale.setScalar(pulse);
          }
        }
      }
    }
  }

  public dispose(): void {
    this.clearDynamicVisuals();
    this.hitSphereGeo.dispose();
    this.hitMat.dispose();
    this.quakeDotGeo.dispose();
    this.quakeRingGeo.dispose();
    this.volcanoGeo.dispose();
    this.stormRingGeo.dispose();
    this.stormInnerGeo.dispose();
    this.wildfireGeo.dispose();
  }
}
