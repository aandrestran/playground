precision highp float;

uniform sampler2D uCloudsMap;
uniform vec3 uSunDirWorld;
uniform vec3 uSunDirLocal;
uniform float uCloudOffset;
uniform float uTime;
uniform float uAtmosphereEnabled;

varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 P = normalize(vLocalDir);
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDirWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Subtle zonal shear gives living atmospheric motion while keeping 8K swirls crisp
  float shear = sin(vUv.y * 12.566 + uTime * 0.03) * 0.0007;
  vec2 driftedUv = vec2(fract(vUv.x + uCloudOffset + shear), vUv.y);

  float rawDensity = texture2D(uCloudsMap, driftedUv).r;
  // Filter thin global haze so real storm systems & cloud bands float over crisp visible continents and oceans
  float density = smoothstep(0.18, 0.88, rawDensity);
  if (density < 0.01) discard;

  // Volumetric-feeling directional cloud self-shadowing along tangent projection of sun vector
  vec3 Tlocal = vec3(P.z, 0.0, -P.x);
  float tLen = length(Tlocal);
  Tlocal = tLen > 0.0005 ? Tlocal / tLen : vec3(1.0, 0.0, 0.0);
  vec3 Blocal = normalize(cross(P, Tlocal));

  vec3 sunLocal = normalize(uSunDirLocal);
  vec2 sunUvStep = vec2(dot(sunLocal, Tlocal), dot(sunLocal, Blocal)) * 0.0014;
  float densityTowardSun = smoothstep(
    0.18,
    0.88,
    texture2D(
      uCloudsMap,
      vec2(fract(driftedUv.x + sunUvStep.x), clamp(driftedUv.y + sunUvStep.y, 0.001, 0.999))
    ).r
  );

  float reliefShade = clamp(1.0 - (densityTowardSun - density) * 1.5, 0.62, 1.18);

  float NdotL = dot(N, L);
  float dayLit = smoothstep(-0.12, 0.22, NdotL);
  float twDist = (NdotL - 0.01) / 0.115;
  float twilight = exp(-(twDist * twDist)) * uAtmosphereEnabled;
  float NdotV = max(dot(N, V), 0.0);

  // Day cloud tops are crisp bright white; terminator clouds catch fiery amber-rose sunlight; night clouds stay obsidian-subtle
  vec3 dayColor = vec3(0.98, 0.99, 1.02) * (0.08 + 1.05 * max(NdotL, 0.0)) * reliefShade;
  vec3 sunsetTint = vec3(1.22, 0.42, 0.16) * twilight * (0.52 + 0.48 * density);
  vec3 nightCloud = vec3(0.0022, 0.0038, 0.0085) * (1.0 - dayLit);

  // Subtle forward-scattered silver-lining near grazing sun angles
  float fDot = max(dot(-V, L), 0.0);
  float fDot2 = fDot * fDot;
  float forwardScatter = (fDot2 * fDot2 * fDot2) * (1.0 - density * 0.55) * (dayLit + twilight * 0.7);
  vec3 silverLining = vec3(1.0, 0.85, 0.72) * forwardScatter * 0.26;

  // Keep daytime clouds crisp & wispy while making night clouds delicate so Black Marble cities blaze cleanly below
  float invView = clamp(1.0 - NdotV, 0.0, 1.0);
  float limbBoost = mix(1.0, 1.14, invView > 0.0 ? pow(invView, 2.5) : 0.0);
  float alpha = clamp(pow(max(density, 1e-5), 1.25) * 0.78 * limbBoost * mix(0.24, 1.0, dayLit + twilight * 0.45), 0.0, 0.88);

  vec3 color = dayColor + sunsetTint + nightCloud + silverLining;
  gl_FragColor = vec4(color, alpha);
}
