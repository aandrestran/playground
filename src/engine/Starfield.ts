import * as THREE from 'three';

const STAR_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vBrightness;

  void main() {
    vColor = aColor;
    vBrightness = clamp(aSize / 2.6, 0.25, 1.0);
    // Strip camera translation so stars reside at optical infinity with zero parallax against Milky Way
    vec4 mvPos = vec4(mat3(modelViewMatrix) * position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aSize * (160.0 / max(-mvPos.z, 1.0)), 1.0, 4.2);
  }
`;

const STAR_FRAG = /* glsl */ `
  precision mediump float;
  varying vec3 vColor;
  varying float vBrightness;

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    if (d > 0.5) discard;
    float core = exp(-d * d * 24.0);
    float halo = exp(-d * d * 6.5) * 0.32;
    float alpha = clamp((core + halo) * vBrightness, 0.0, 1.0);
    gl_FragColor = vec4(vColor * (core * 1.15 + halo), alpha);
  }
`;

// Deterministic PRNG so star catalog stays consistent across reloads
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Realistic blackbody B-V stellar colors (O/B blue-white -> F/G white-yellow -> K/M amber)
const SPECTRAL_PALETTE = [
  new THREE.Color('#9bb8ff'),
  new THREE.Color('#cad8ff'),
  new THREE.Color('#f4f6ff'),
  new THREE.Color('#fff5e6'),
  new THREE.Color('#ffd9a8'),
  new THREE.Color('#ffb87a'),
];

export class Starfield {
  public readonly group = new THREE.Group();
  private skyMesh: THREE.Mesh;
  private starPoints: THREE.Points;

  constructor(milkyWayTexture: THREE.Texture) {
    this.group.name = 'StarfieldGroup';

    const skyGeo = new THREE.SphereGeometry(195, 64, 32);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uStarsMap: { value: milkyWayTexture },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mvPos = vec4(mat3(modelViewMatrix) * position, 1.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D uStarsMap;
        varying vec2 vUv;
        void main() {
          vec3 srgb = max(texture2D(uStarsMap, vUv).rgb, vec3(0.0));
          vec3 linear = mix(srgb / 12.92, pow((srgb + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), srgb));
          gl_FragColor = vec4(linear * vec3(1.15, 1.22, 1.45), 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.renderOrder = -10;
    this.skyMesh.frustumCulled = false;
    this.group.add(this.skyMesh);

    const starCount = 4500;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const sizes = new Float32Array(starCount);
    const rand = mulberry32(20261213);

    for (let i = 0; i < starCount; i++) {
      // Uniform distribution on celestial sphere + subtle galactic plane concentration
      const u = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const r = 178 + rand() * 8;
      const sinTheta = Math.sqrt(Math.max(0, 1 - u * u));

      positions[i * 3] = r * sinTheta * Math.cos(phi);
      positions[i * 3 + 1] = r * u;
      positions[i * 3 + 2] = r * sinTheta * Math.sin(phi);

      const magRoll = Math.pow(rand(), 3.6);
      sizes[i] = 1.05 + magRoll * 2.75;

      const colorIdx = Math.min(
        SPECTRAL_PALETTE.length - 1,
        Math.floor(Math.pow(rand(), 0.85) * SPECTRAL_PALETTE.length),
      );
      const col = SPECTRAL_PALETTE[colorIdx];
      const dim = 0.45 + 0.55 * (0.3 + magRoll * 0.7);
      colors[i * 3] = col.r * dim;
      colors[i * 3 + 1] = col.g * dim;
      colors[i * 3 + 2] = col.b * dim;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    const starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.starPoints = new THREE.Points(starGeo, starMat);
    this.starPoints.renderOrder = -9;
    this.starPoints.frustumCulled = false;
    this.group.add(this.starPoints);
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.starPoints.geometry.dispose();
    (this.starPoints.material as THREE.Material).dispose();
  }
}
