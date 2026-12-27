precision highp float;

#define PI 3.14159265359
#define MOON_RADIUS_ER 0.272704

uniform sampler2D uCloudsMap;
uniform vec3 uSunDirWorld;
uniform vec3 uSunDirLocal;
uniform vec3 uMoonPosWorld;
uniform float uInvSunDistEr;
uniform float uSunAngularRadiusRad;
uniform float uMoonEclipseActive;
uniform float uCloudOffset;
uniform float uTime;
uniform float uAtmosphereEnabled;
uniform float uIsLiveClouds;

varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float computeSolarEclipseObscuration(vec3 worldPos, vec3 sunDirWorld) {
  if (uMoonEclipseActive < 0.5) return 0.0;
  if (dot(worldPos, sunDirWorld) <= -0.15) return 0.0;
  vec3 toMoon = uMoonPosWorld - worldPos;
  if (dot(toMoon, sunDirWorld) <= 0.0) return 0.0;
  float dM = length(toMoon);
  if (dM < MOON_RADIUS_ER) return 1.0;

  vec3 dirMoon = toMoon / dM;
  vec3 dirSun = normalize(sunDirWorld - worldPos * uInvSunDistEr);
  float theta = 2.0 * asin(clamp(0.5 * length(dirMoon - dirSun), 0.0, 1.0));
  float alphaS = uSunAngularRadiusRad;
  float alphaM = asin(clamp(MOON_RADIUS_ER / dM, 0.0, 1.0));

  if (theta >= alphaS + alphaM) return 0.0;
  if (theta <= max(alphaM - alphaS, 0.0)) return 1.0;
  if (theta <= max(alphaS - alphaM, 0.0)) {
    float ratio = alphaM / max(alphaS, 1e-6);
    return clamp(ratio * ratio, 0.0, 1.0);
  }
  float r1 = alphaS;
  float r2 = alphaM;
  float cos1 = clamp((theta * theta + r1 * r1 - r2 * r2) / (2.0 * theta * r1), -1.0, 1.0);
  float cos2 = clamp((theta * theta + r2 * r2 - r1 * r1) / (2.0 * theta * r2), -1.0, 1.0);
  float radical = max(0.0, (-theta + r1 + r2) * (theta + r1 - r2) * (theta - r1 + r2) * (theta + r1 + r2));
  float area = r1 * r1 * acos(cos1) + r2 * r2 * acos(cos2) - 0.5 * sqrt(radical);
  return clamp(area / (PI * r1 * r1), 0.0, 1.0);
}

float calibrateCloudDensity(float rawDensity, float absSinLat, float isLive) {
  // Static 8K NASA visible-light mosaic: clean thin-haze cutoff
  float staticDensity = smoothstep(0.18, 0.88, rawDensity);

  // Live EUMETSAT thermal IR composite: cold polar ice & winter ground read bright white in IR.
  // Smoothly raise the high-latitude floor & attenuate uniform polar IR bias while keeping real storm systems crisp.
  float polarFactor = smoothstep(0.74, 0.96, absSinLat);
  float lowCut = mix(0.28, 0.62, polarFactor);
  float liveBase = smoothstep(lowCut, 0.96, rawDensity);
  float liveShaped = liveBase > 0.0 ? pow(liveBase, 1.38) : 0.0;
  float liveDensity = liveShaped * mix(1.0, 0.42, polarFactor);

  return mix(staticDensity, liveDensity, isLive);
}

void main() {
  vec3 P = normalize(vLocalDir);
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDirWorld);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Keep live satellite storms locked to exact real-world geography; gently animate static 8K NASA clouds
  float shear = (1.0 - uIsLiveClouds) * sin(vUv.y * 12.566 + uTime * 0.03) * 0.0007;
  vec2 driftedUv = vec2(vUv.x + uCloudOffset + shear, vUv.y);

  // Compute both cloud taps in uniform control flow before discard (avoids helper-lane derivative corruption)
  float rawDensity = texture2D(uCloudsMap, driftedUv).r;
  float density = calibrateCloudDensity(rawDensity, abs(P.y), uIsLiveClouds);

  // Pole-safe tangent basis for directional cloud self-shadowing along tangent projection of sun vector
  float phi = vUv.x * 6.28318530718;
  vec3 Tlocal = vec3(sin(phi), 0.0, cos(phi));
  vec3 Blocal = normalize(cross(P, Tlocal));

  vec3 sunLocal = normalize(uSunDirLocal);
  vec2 sunUvStep = vec2(dot(sunLocal, Tlocal), dot(sunLocal, Blocal)) * 0.0014;
  float rawDensityTowardSun = texture2D(
    uCloudsMap,
    vec2(driftedUv.x + sunUvStep.x, clamp(driftedUv.y + sunUvStep.y, 0.001, 0.999))
  ).r;

  if (density < 0.01) discard;

  float densityTowardSun = calibrateCloudDensity(rawDensityTowardSun, abs(P.y), uIsLiveClouds);
  float reliefShade = clamp(1.0 - (densityTowardSun - density) * 1.5, 0.62, 1.18);

  float NdotL = dot(N, L);
  float dayLit = smoothstep(-0.12, 0.22, NdotL);
  float twDist = (NdotL - 0.01) / 0.115;
  float twilight = exp(-(twDist * twDist)) * uAtmosphereEnabled;
  float NdotV = max(dot(N, V), 0.0);

  // Lunar umbra & penumbra shadow cast across the cloud deck during solar eclipses
  float eclipseObscuration = computeSolarEclipseObscuration(vWorldPos, L);
  float eclipseLight = mix(1.0, 0.02, eclipseObscuration);

  // Day cloud tops are crisp bright white; terminator clouds catch fiery amber-rose sunlight; night clouds stay obsidian-subtle
  vec3 dayColor = vec3(0.98, 0.99, 1.02) * (0.08 * dayLit + 1.05 * max(NdotL, 0.0)) * reliefShade * eclipseLight;
  vec3 sunsetTint = vec3(1.22, 0.42, 0.16) * twilight * (0.52 + 0.48 * density) * eclipseLight;
  vec3 nightCloud = vec3(0.0022, 0.0038, 0.0085) * (1.0 - dayLit);

  // Subtle forward-scattered silver-lining near grazing sun angles
  float fDot = max(dot(-V, L), 0.0);
  float fDot2 = fDot * fDot;
  float forwardScatter = (fDot2 * fDot2 * fDot2) * (1.0 - density * 0.55) * (dayLit + twilight * 0.7);
  vec3 silverLining = vec3(1.0, 0.85, 0.72) * forwardScatter * 0.26 * eclipseLight;

  // Keep daytime clouds crisp & wispy while making night clouds delicate so Black Marble cities blaze cleanly below
  float invView = clamp(1.0 - NdotV, 0.0, 1.0);
  float limbBoost = mix(1.0, 1.14, invView > 0.0 ? pow(invView, 2.5) : 0.0);
  float shapedAlpha = density > 0.0 ? pow(density, 1.25) : 0.0;
  float alpha = clamp(shapedAlpha * 0.80 * limbBoost * mix(0.24, 1.0, dayLit + twilight * 0.45), 0.0, 0.88);

  vec3 color = dayColor + sunsetTint + nightCloud + silverLining;
  gl_FragColor = vec4(color, alpha);
}
