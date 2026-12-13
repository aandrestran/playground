import * as THREE from 'three';
import { latLonToVector3 } from './math/geo';
import auroraVert from './shaders/aurora.vert.glsl?raw';
import auroraFrag from './shaders/aurora.frag.glsl?raw';

// Real IGRF geomagnetic dipole poles (approximate 2025-2026 epoch)
const NORTH_GEOMAG = { lat: 80.8, lon: -72.8 };
const SOUTH_GEOMAG = { lat: -80.8, lon: 107.2 };

function buildAuroraOvalGeometry(
  poleLat: number,
  poleLon: number,
  colatitudeDeg: number,
  baseRadius: number,
  topRadius: number,
  phaseOffset: number,
  segments = 192,
  heightRings = 10,
): THREE.BufferGeometry {
  const poleAxis = latLonToVector3(poleLat, poleLon, 1.0).normalize();
  const ref = Math.abs(poleAxis.y) < 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const basisU = new THREE.Vector3().crossVectors(ref, poleAxis).normalize();
  const basisV = new THREE.Vector3().crossVectors(poleAxis, basisU).normalize();

  const colatRad = THREE.MathUtils.degToRad(colatitudeDeg);
  const vertexCount = (segments + 1) * (heightRings + 1);
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const phases = new Float32Array(vertexCount);
  const indices: number[] = [];

  const dir = new THREE.Vector3();
  let ptr = 0;

  for (let iy = 0; iy <= heightRings; iy++) {
    const v = iy / heightRings;
    const r = THREE.MathUtils.lerp(baseRadius, topRadius, v);

    for (let ix = 0; ix <= segments; ix++) {
      const u = ix / segments;
      const theta = u * Math.PI * 2;
      // Natural organic ripple in auroral oval radius
      const localColat =
        colatRad +
        Math.sin(theta * 2 + phaseOffset * 6.283) * 0.022 +
        Math.cos(theta * 3 - phaseOffset * 4.0) * 0.014;

      const sinC = Math.sin(localColat);
      const cosC = Math.cos(localColat);

      dir
        .copy(poleAxis)
        .multiplyScalar(cosC)
        .addScaledVector(basisU, sinC * Math.cos(theta))
        .addScaledVector(basisV, sinC * Math.sin(theta))
        .normalize();

      positions[ptr * 3] = dir.x * r;
      positions[ptr * 3 + 1] = dir.y * r;
      positions[ptr * 3 + 2] = dir.z * r;
      uvs[ptr * 2] = u;
      uvs[ptr * 2 + 1] = v;
      phases[ptr] = phaseOffset;
      ptr++;
    }
  }

  for (let iy = 0; iy < heightRings; iy++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iy * (segments + 1) + ix;
      const b = a + 1;
      const c = a + (segments + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setIndex(indices);
  return geo;
}

export class AuroraLayer {
  public readonly group = new THREE.Group();
  private material: THREE.ShaderMaterial;
  private meshes: THREE.Mesh[] = [];

  constructor() {
    this.group.name = 'AuroraLayer';

    this.material = new THREE.ShaderMaterial({
      vertexShader: auroraVert,
      fragmentShader: auroraFrag,
      uniforms: {
        uTime: { value: 0 },
        uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
        uIntensity: { value: 1.45 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const curtainConfigs = [
      { colat: 17.0, base: 1.012, top: 1.064, phase: 0.0 },
      { colat: 19.6, base: 1.011, top: 1.058, phase: 0.37 },
      { colat: 21.8, base: 1.012, top: 1.050, phase: 0.71 },
    ];

    for (const pole of [NORTH_GEOMAG, SOUTH_GEOMAG]) {
      for (const cfg of curtainConfigs) {
        const geo = buildAuroraOvalGeometry(
          pole.lat,
          pole.lon,
          cfg.colat,
          cfg.base,
          cfg.top,
          cfg.phase,
        );
        const mesh = new THREE.Mesh(geo, this.material);
        mesh.renderOrder = 6;
        this.meshes.push(mesh);
        this.group.add(mesh);
      }
    }
  }

  public update(elapsedSec: number, sunDirWorld: THREE.Vector3, visible: boolean): void {
    this.group.visible = visible;
    if (!visible) return;
    this.material.uniforms.uTime.value = elapsedSec;
    this.material.uniforms.uSunDirWorld.value.copy(sunDirWorld);
  }

  public dispose(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
    }
    this.material.dispose();
  }
}
