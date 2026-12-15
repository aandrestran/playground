uniform float uTime;

varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vCurtainPhase;

attribute float aPhase;

void main() {
  vUv = uv;
  vCurtainPhase = aPhase;

  // Gentle geomagnetic wave undulation along the auroral oval
  vec3 pos = position;
  float wave = sin(uv.x * 37.699 + uTime * 0.45 + aPhase * 6.283) * 0.0045
             + cos(uv.x * 75.398 - uTime * 0.32 + aPhase * 3.141) * 0.0025;
  pos += normalize(position) * (wave * uv.y);

  vLocalDir = normalize(pos);
  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normalize(position));

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
