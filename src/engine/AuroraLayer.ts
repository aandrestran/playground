import * as THREE from 'three';
import { latLonToVector3 } from './math/geo';
import auroraVert from './shaders/aurora.vert.glsl?raw';
import auroraFrag from './shaders/aurora.frag.glsl?raw';
import auroraCanopyVert from './shaders/aurora-canopy.vert.glsl?raw';
import auroraCanopyFrag from './shaders/aurora-canopy.frag.glsl?raw';

// Real IGRF geomagnetic dipole poles (approximate 2025-2026 epoch)
const NORTH_GEOMAG = { lat: 80.8, lon: -72.8 };
const SOUTH_GEOMAG = { lat: -80.8, lon: 107.2 };

function createEmptyOvationTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array([0, 0, 0, 255]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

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
  private readonly canopyGroup = new THREE.Group();
  private readonly fallbackOvationTex: THREE.DataTexture;
  private liveOvationTex: THREE.DataTexture | null = null;

  private readonly curtainMaterial: THREE.ShaderMaterial;
  private readonly curtainMeshes: THREE.Mesh[] = [];
  private readonly stormOnlyCurtains: THREE.Mesh[] = [];

  private readonly canopyMaterials: THREE.ShaderMaterial[] = [];
  private readonly canopyMeshes: THREE.Mesh[] = [];

  constructor(isSoftwareRenderer = false) {
    this.group.name = 'AuroraLayer';
    this.canopyGroup.name = 'OvationVolumetricCanopy';
    this.canopyGroup.visible = false;
    this.group.add(this.canopyGroup);

    this.fallbackOvationTex = createEmptyOvationTexture();

    this.curtainMaterial = new THREE.ShaderMaterial({
      vertexShader: auroraVert,
      fragmentShader: auroraFrag,
      uniforms: {
        uTime: { value: 0 },
        uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
        uIntensity: { value: 1.45 },
        uOvationMap: { value: this.fallbackOvationTex },
        uUseLiveOvation: { value: 0 },
        uKpIndex: { value: 2.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    // Core oval curtains (always active) + wider storm-latitude curtains (used when live NOAA OVATION is active)
    const curtainConfigs = [
      { colat: 16.5, base: 1.012, top: 1.064, phase: 0.0, stormOnly: false },
      { colat: 19.4, base: 1.011, top: 1.058, phase: 0.37, stormOnly: false },
      { colat: 21.8, base: 1.012, top: 1.052, phase: 0.71, stormOnly: false },
      { colat: 25.0, base: 1.012, top: 1.050, phase: 0.19, stormOnly: true },
      { colat: 29.0, base: 1.012, top: 1.046, phase: 0.56, stormOnly: true },
    ];

    const segs = isSoftwareRenderer ? 96 : 192;
    const rings = isSoftwareRenderer ? 5 : 8;
    for (const pole of [NORTH_GEOMAG, SOUTH_GEOMAG]) {
      for (const cfg of curtainConfigs) {
        const geo = buildAuroraOvalGeometry(
          pole.lat,
          pole.lon,
          cfg.colat,
          cfg.base,
          cfg.top,
          cfg.phase,
          segs,
          rings,
        );
        const mesh = new THREE.Mesh(geo, this.curtainMaterial);
        mesh.renderOrder = 6;
        if (cfg.stormOnly) {
          mesh.visible = false;
          this.stormOnlyCurtains.push(mesh);
        }
        this.curtainMeshes.push(mesh);
        this.group.add(mesh);
      }
    }

    // Multi-shell volumetric NOAA OVATION polar canopy (North & South |lat| 38°..89.5°)
    // Renders exact real-time NOAA probability at any latitude, including mid-latitude G3-G5 storms.
    const shellDefs = isSoftwareRenderer
      ? [
          { radius: 1.018, h: 0.22 },
          { radius: 1.036, h: 0.56 },
        ]
      : [
          { radius: 1.015, h: 0.10 },
          { radius: 1.022, h: 0.25 },
          { radius: 1.030, h: 0.42 },
          { radius: 1.038, h: 0.58 },
          { radius: 1.047, h: 0.74 },
          { radius: 1.056, h: 0.88 },
        ];

    const capSegW = isSoftwareRenderer ? 48 : 96;
    const capSegH = isSoftwareRenderer ? 10 : 20;
    const northThetaStart = THREE.MathUtils.degToRad(0.5);
    const northThetaLen = THREE.MathUtils.degToRad(51.5); // 89.5°N down to 38°N
    const southThetaStart = THREE.MathUtils.degToRad(128.0); // 38°S down to 89.5°S
    const southThetaLen = THREE.MathUtils.degToRad(51.5);

    const shellWeight = 2.55 / shellDefs.length;
    for (const def of shellDefs) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: auroraCanopyVert,
        fragmentShader: auroraCanopyFrag,
        uniforms: {
          uTime: { value: 0 },
          uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
          uOvationMap: { value: this.fallbackOvationTex },
          uKpIndex: { value: 2.0 },
          uLayerHeight: { value: def.h },
          uShellWeight: { value: shellWeight },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      this.canopyMaterials.push(mat);

      const northGeo = new THREE.SphereGeometry(
        def.radius,
        capSegW,
        capSegH,
        0,
        Math.PI * 2,
        northThetaStart,
        northThetaLen,
      );
      const southGeo = new THREE.SphereGeometry(
        def.radius,
        capSegW,
        capSegH,
        0,
        Math.PI * 2,
        southThetaStart,
        southThetaLen,
      );

      for (const geo of [northGeo, southGeo]) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 5;
        this.canopyMeshes.push(mesh);
        this.canopyGroup.add(mesh);
      }
    }
  }

  public hasLiveOvation(): boolean {
    return this.liveOvationTex !== null;
  }

  public setLiveOvationTexture(texture: THREE.DataTexture | null): void {
    if (this.liveOvationTex && this.liveOvationTex !== texture) {
      this.liveOvationTex.dispose();
    }
    this.liveOvationTex = texture;
    const activeTex = texture ?? this.fallbackOvationTex;
    this.curtainMaterial.uniforms.uOvationMap.value = activeTex;
    for (const mat of this.canopyMaterials) {
      mat.uniforms.uOvationMap.value = activeTex;
    }
  }

  public update(
    elapsedSec: number,
    sunDirWorld: THREE.Vector3,
    visible: boolean,
    preferLiveOvation: boolean,
    kpIndex: number | null,
  ): void {
    this.group.visible = visible;
    if (!visible) return;

    const liveActive = preferLiveOvation && this.liveOvationTex !== null;
    const kpVal = kpIndex !== null && Number.isFinite(kpIndex) ? kpIndex : 2.0;

    this.curtainMaterial.uniforms.uTime.value = elapsedSec;
    this.curtainMaterial.uniforms.uSunDirWorld.value.copy(sunDirWorld);
    this.curtainMaterial.uniforms.uUseLiveOvation.value = liveActive ? 1.0 : 0.0;
    this.curtainMaterial.uniforms.uKpIndex.value = kpVal;

    for (const m of this.stormOnlyCurtains) {
      m.visible = liveActive;
    }

    this.canopyGroup.visible = liveActive;
    if (liveActive) {
      for (const mat of this.canopyMaterials) {
        mat.uniforms.uTime.value = elapsedSec;
        mat.uniforms.uSunDirWorld.value.copy(sunDirWorld);
        mat.uniforms.uKpIndex.value = kpVal;
      }
    }
  }

  public dispose(): void {
    for (const m of this.curtainMeshes) {
      m.geometry.dispose();
    }
    for (const m of this.canopyMeshes) {
      m.geometry.dispose();
    }
    this.curtainMaterial.dispose();
    for (const mat of this.canopyMaterials) {
      mat.dispose();
    }
    this.fallbackOvationTex.dispose();
    this.liveOvationTex?.dispose();
    this.liveOvationTex = null;
  }
}
