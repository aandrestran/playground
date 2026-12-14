import * as THREE from 'three';

const SUN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SUN_FRAG = /* glsl */ `
  precision highp float;

  uniform float uOcclusion;
  uniform float uTime;

  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);
    if (d > 1.0) discard;

    // Blazing solar photosphere core
    float disc = smoothstep(0.11, 0.055, d);
    // Exponential solar corona falloff
    float innerCorona = exp(-d * 6.8) * 1.15;
    float outerCorona = exp(-d * 2.8) * 0.34;

    // Subtle optical diffraction rays & horizontal orbital lens glint (zero-safe integer power)
    float angle = atan(p.y, p.x);
    float cRay = abs(cos(angle * 3.0 + 0.35));
    float c2 = cRay * cRay;
    float c4 = c2 * c2;
    float c8 = c4 * c4;
    float rays = (c8 * c4 * c2) * exp(-d * 4.2) * 0.24;
    float anamorphic = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 2.4) * 0.42;

    vec3 coreColor = vec3(1.0, 0.98, 0.92) * disc * 3.2;
    vec3 coronaColor = vec3(1.0, 0.84, 0.58) * innerCorona
                     + vec3(0.95, 0.56, 0.26) * outerCorona
                     + vec3(0.95, 0.88, 0.78) * rays
                     + vec3(0.80, 0.90, 1.0) * anamorphic;

    // Dramatic warm diamond-ring pulse as the Sun peeks over Earth's horizon
    float limbFlash = smoothstep(0.02, 0.35, uOcclusion) * (1.0 - smoothstep(0.35, 0.85, uOcclusion));
    vec3 diamondRing = vec3(1.0, 0.62, 0.28) * exp(-d * 3.5) * limbFlash * 0.65;

    vec3 finalColor = (coreColor + coronaColor + diamondRing) * uOcclusion;
    float alpha = clamp((disc + innerCorona + outerCorona + anamorphic) * uOcclusion, 0.0, 1.0);
    if (alpha < 0.002) discard;

    gl_FragColor = vec4(finalColor, alpha);
  }
`;

export class SunSystem {
  public readonly group = new THREE.Group();
  public readonly sunDistance = 125;
  private spriteMesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private readonly sunWorldPos = new THREE.Vector3();
  private readonly toSun = new THREE.Vector3();
  private readonly toEarth = new THREE.Vector3();
  private readonly parentWorldQuat = new THREE.Quaternion();

  constructor() {
    this.group.name = 'SunSystem';

    const planeGeo = new THREE.PlaneGeometry(24, 24);
    this.material = new THREE.ShaderMaterial({
      vertexShader: SUN_VERT,
      fragmentShader: SUN_FRAG,
      uniforms: {
        uOcclusion: { value: 1.0 },
        uTime: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.spriteMesh = new THREE.Mesh(planeGeo, this.material);
    this.spriteMesh.renderOrder = 20;
    this.group.add(this.spriteMesh);
  }

  public update(
    sunDirectionEq: THREE.Vector3,
    camera: THREE.Camera,
    elapsedSec: number,
  ): void {
    this.spriteMesh.position.copy(sunDirectionEq).multiplyScalar(this.sunDistance);
    // Compensate for eclipticTiltGroup rotation so solar billboard & lens flare stay perfectly screen-aligned
    this.group.getWorldQuaternion(this.parentWorldQuat).invert();
    this.spriteMesh.quaternion.copy(this.parentWorldQuat).multiply(camera.quaternion);
    this.material.uniforms.uTime.value = elapsedSec;

    // Analytic Earth-sphere eclipse occlusion from camera perspective
    this.spriteMesh.getWorldPosition(this.sunWorldPos);
    this.toSun.subVectors(this.sunWorldPos, camera.position);
    const distToSun = this.toSun.length();
    this.toSun.divideScalar(Math.max(distToSun, 0.001));

    this.toEarth.set(0, 0, 0).sub(camera.position);
    const distToEarth = this.toEarth.length();

    if (distToEarth < distToSun && distToEarth > 1.001) {
      const proj = this.toEarth.dot(this.toSun);
      if (proj > 0) {
        const perpSq = Math.max(0, distToEarth * distToEarth - proj * proj);
        const perpDist = Math.sqrt(perpSq);
        // Smooth atmospheric sunrise transition across [0.985, 1.055] Earth radii
        const visibility = THREE.MathUtils.smoothstep(perpDist, 0.985, 1.06);
        this.material.uniforms.uOcclusion.value = visibility;
        return;
      }
    }
    this.material.uniforms.uOcclusion.value = 1.0;
  }

  public dispose(): void {
    this.spriteMesh.geometry.dispose();
    this.material.dispose();
  }
}
