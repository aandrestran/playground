import * as THREE from 'three';
import { mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import countries from 'world-atlas/countries-110m.json?raw';
import { latLonToVector3, vector3ToLatLon } from './math/geo';

const CLEARANCE = 0.0032;
const MAX_ARC = THREE.MathUtils.degToRad(0.5);

/** Shared land boundaries only. Trace short arcs on the sphere, including across ±180°. */
export function boundaryVertices(lines: number[][][]): THREE.Vector3[] {
  const vertices: THREE.Vector3[] = [];
  for (const points of lines) {
    if (points.length < 2) continue;
    const [lon, lat] = points[0];
    let from = latLonToVector3(lat, lon);
    for (let i = 1; i < points.length; i++) {
      const [nextLon, nextLat] = points[i];
      const to = latLonToVector3(nextLat, nextLon);
      const steps = Math.ceil(from.angleTo(to) / MAX_ARC);
      let previous = from;
      for (let j = 1; j <= steps; j++) {
        const next = j === steps ? to : from.clone().lerp(to, j / steps).normalize();
        vertices.push(previous, next);
        previous = next;
      }
      from = to;
    }
  }
  return vertices;
}

export class CountryBorders {
  readonly segments: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly directions: THREE.Vector3[];
  private readonly heights: number[];
  private displacement = -1;

  constructor(sampleHeight: (lat: number, lon: number) => number) {
    const atlas: Topology<{ countries: GeometryCollection }> = JSON.parse(countries);
    const borders = mesh(atlas, atlas.objects.countries, (a, b) => a !== b);
    this.directions = boundaryVertices(borders.coordinates);
    this.heights = this.directions.map((v) => {
      const { lat, lon } = vector3ToLatLon(v);
      return sampleHeight(lat, lon);
    });
    this.segments = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(this.directions),
      new THREE.LineBasicMaterial({ color: 0xffad42, transparent: true, opacity: 0.88, depthWrite: false }),
    );
    this.segments.name = 'CountryBorders';
    this.segments.renderOrder = 3;
    this.setDisplacement(0);
  }

  setDisplacement(scale: number): void {
    if (scale === this.displacement) return;
    this.displacement = scale;
    const geometry = this.segments.geometry;
    const positions = geometry.getAttribute('position');
    this.directions.forEach((v, i) => {
      const radius = 1 + CLEARANCE + scale * this.heights[i];
      positions.setXYZ(i, v.x * radius, v.y * radius, v.z * radius);
    });
    positions.needsUpdate = true;
    geometry.computeBoundingSphere();
  }

  dispose(): void {
    this.segments.removeFromParent();
    this.segments.geometry.dispose();
    this.segments.material.dispose();
  }
}
