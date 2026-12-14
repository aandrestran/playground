uniform sampler2D uElevationMap;
uniform float uDisplacementScale;
uniform float uTerrainRelief;
uniform float uSeaLevel;

varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying float vLandHeight;

void main() {
  vUv = uv;
  vec3 unitDir = normalize(position);
  vLocalDir = unitDir;

  // Coincident pole vertices share one canonical elevation sample so no polar pinhole/crack forms
  vec2 elevUv = abs(unitDir.y) > 0.99999 ? vec2(0.5, uv.y) : uv;
  float rawElev = texture2D(uElevationMap, elevUv).r;
  float landHeight = clamp((rawElev - uSeaLevel) / (1.0 - uSeaLevel), 0.0, 1.0);
  // Safe sub-linear lift (no pow(0.0, y) UB in GLSL ES!) emphasizes mountain cordilleras cleanly
  float shapedHeight = landHeight > 0.0 ? mix(landHeight, sqrt(landHeight), 0.28) : 0.0;
  vLandHeight = landHeight;

  float displacement = shapedHeight * uDisplacementScale * uTerrainRelief;
  vec3 displacedPos = position + unitDir * displacement;
  vLocalPos = displacedPos;

  // Pole-safe analytic meridian tangent derived directly from uv.x (always unit-length & triangle-consistent)
  float phi = uv.x * 6.28318530718;
  vec3 tLocal = vec3(sin(phi), 0.0, cos(phi));
  vec3 bLocal = normalize(cross(unitDir, tLocal));

  vec4 worldPosition = modelMatrix * vec4(displacedPos, 1.0);
  mat3 worldRot = mat3(modelMatrix);

  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(worldRot * unitDir);
  vWorldTangent = normalize(worldRot * tLocal);
  vWorldBitangent = normalize(worldRot * bLocal);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
