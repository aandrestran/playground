import * as THREE from 'three';
import { EARTH_RADIUS_KM } from './math/geo';

const MOON_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldTangent;
  varying vec3 vWorldBitangent;

  void main() {
    vUv = uv;
    vec3 unitDir = normalize(position);
    float phi = uv.x * 6.28318530718;
    vec3 tLocal = vec3(sin(phi), 0.0, cos(phi));
    vec3 bLocal = normalize(cross(unitDir, tLocal));

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    mat3 worldRot = mat3(modelMatrix);

    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(worldRot * unitDir);
    vWorldTangent = normalize(worldRot * tLocal);
    vWorldBitangent = normalize(worldRot * bLocal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const MOON_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uAlbedoMap;
  uniform sampler2D uNormalMap;
  uniform vec3 uSunDirWorld;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldTangent;
  varying vec3 vWorldBitangent;

  void main() {
    vec3 Ngeom = normalize(vWorldNormal);
    vec3 T = normalize(vWorldTangent);
    vec3 B = normalize(vWorldBitangent);

    vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
    vec3 N = normalize(T * (mapN.x * 1.45) + B * (mapN.y * 1.45) + Ngeom * max(mapN.z, 0.01));

    vec3 L = normalize(uSunDirWorld);
    vec3 V = normalize(cameraPosition - vWorldPos);

    vec3 rawTex = max(texture2D(uAlbedoMap, vUv).rgb, vec3(0.0));
    vec3 albedo = mix(rawTex / 12.92, pow((rawTex + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), rawTex));
    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.02);

    // Lommel-Seeliger lunar regolith reflectance captures flat limb brightness & crisp crater shadows
    float lommel = NdotL / max(NdotL + NdotV, 0.05);
    float terminatorMask = smoothstep(-0.04, 0.08, dot(Ngeom, L));
    float regolithShade = mix(NdotL, lommel * 1.65, 0.62) * terminatorMask;

    // Physically phase-modulated cool blue-silver Earthshine on the unlit lunar near side only
    vec3 toEarth = normalize(-vWorldPos);
    float earthLitFraction = clamp(0.5 * (1.0 - dot(toEarth, L)), 0.0, 1.0);
    float earthshine = max(dot(Ngeom, toEarth), 0.0) * (1.0 - terminatorMask) * earthLitFraction * 0.085;

    vec3 color = albedo * (vec3(1.04, 1.01, 0.97) * regolithShade * 1.32 + vec3(0.42, 0.62, 0.94) * earthshine);
    gl_FragColor = vec4(color, 1.0);
  }
`;

// Real Moon radius / Earth radius = 1737.4 / 6371.0 = 0.2727
const MOON_RADIUS_UNITS = 0.2727;
const VISUAL_ORBIT_DISTANCE = 9.5;
const ORIGIN = new THREE.Vector3(0, 0, 0);
const LOCAL_UP = new THREE.Vector3(0, 1, 0);

export class MoonSystem {
  public readonly mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private readonly tmpLookMat = new THREE.Matrix4();

  constructor(albedoMap: THREE.Texture, normalMap: THREE.Texture) {
    const geo = new THREE.SphereGeometry(MOON_RADIUS_UNITS, 64, 48);
    this.material = new THREE.ShaderMaterial({
      vertexShader: MOON_VERT,
      fragmentShader: MOON_FRAG,
      uniforms: {
        uAlbedoMap: { value: albedoMap },
        uNormalMap: { value: normalMap },
        uSunDirWorld: { value: new THREE.Vector3(1, 0, 0) },
      },
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'Moon';
  }

  public update(
    moonDirectionEq: THREE.Vector3,
    moonDistanceKm: number,
    sunDirWorld: THREE.Vector3,
    trueScale: boolean,
    visible: boolean,
  ): void {
    this.mesh.visible = visible;
    if (!visible) return;

    const dist = trueScale ? moonDistanceKm / EARTH_RADIUS_KM : VISUAL_ORBIT_DISTANCE;
    this.mesh.position.copy(moonDirectionEq).multiplyScalar(dist);

    // Tidally lock near side toward Earth origin in local equatorial coordinates (immune to axialTilt roll)
    this.tmpLookMat.lookAt(ORIGIN, this.mesh.position, LOCAL_UP);
    this.mesh.quaternion.setFromRotationMatrix(this.tmpLookMat);
    // Align 0° lunar longitude (prime meridian) with Earth-facing hemisphere
    this.mesh.rotateY(-Math.PI * 0.5);

    this.material.uniforms.uSunDirWorld.value.copy(sunDirWorld);
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
