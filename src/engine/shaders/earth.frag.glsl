precision highp float;

#define PI 3.14159265359
#define TWO_PI 6.28318530718
#define MOON_RADIUS_ER 0.272704

uniform sampler2D uDayMap;
uniform sampler2D uNightMap;
uniform sampler2D uNormalMap;
uniform sampler2D uSpecularMap;
uniform sampler2D uCloudsMap;
uniform sampler2D uElevationMap;

uniform vec3 uSunDirWorld;
uniform vec3 uSunDirLocal;
uniform vec3 uMoonPosWorld;
uniform float uInvSunDistEr;
uniform float uSunAngularRadiusRad;
uniform float uMoonEclipseActive;
uniform float uTime;
uniform float uCloudOffset;
uniform float uCloudRadius;
uniform float uCloudsEnabled;
uniform float uCloudShadowsEnabled;
uniform float uIsLiveClouds;
uniform float uCityLightsEnabled;
uniform float uGrid;
uniform float uAtmosphereEnabled;
uniform float uTerrainRelief;
uniform float uDisplacementScale;
uniform float uSeaLevel;

varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying float vLandHeight;

// Compact value noise for shimmering orbital ocean micro-waves
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);

  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);

  return mix(nxy0, nxy1, f.z);
}

vec2 dirToEquirectUv(vec3 d) {
  float lon = dot(d.xz, d.xz) > 1e-12 ? atan(-d.z, d.x) : 0.0;
  float lat = asin(clamp(d.y, -1.0, 1.0));
  return vec2(lon / TWO_PI + 0.5, lat / PI + 0.5);
}

// GGX Microfacet distribution for realistic orbital ocean sun-glint
float distributionGGX(float NdotH, float roughness) {
  float nDotH = clamp(NdotH, 0.0, 1.0);
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = nDotH * nDotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 1e-7);
}

float schlickFresnel(float cosTheta, float F0) {
  float x = clamp(1.0 - cosTheta, 0.0, 1.0);
  float x2 = x * x;
  return F0 + (1.0 - F0) * (x2 * x2 * x);
}

vec3 srgbToLinear(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  return mix(safe / 12.92, pow((safe + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), safe));
}

float calibrateCloudDensity(float rawDensity, float absSinLat, float isLive) {
  float staticDensity = smoothstep(0.20, 0.85, rawDensity);
  float polarFactor = smoothstep(0.74, 0.96, absSinLat);
  float lowCut = mix(0.28, 0.62, polarFactor);
  float liveBase = smoothstep(lowCut, 0.96, rawDensity);
  float liveShaped = liveBase > 0.0 ? pow(liveBase, 1.38) : 0.0;
  float liveDensity = liveShaped * mix(1.0, 0.42, polarFactor);
  return mix(staticDensity, liveDensity, isLive);
}

// Physically accurate Moon-on-Earth solar eclipse obscuration [0 = full Sun, 1 = total umbra]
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

void main() {
  vec3 P = normalize(vLocalDir);
  vec3 Ngeom = normalize(vWorldNormal);
  vec3 T = normalize(vWorldTangent);
  vec3 B = normalize(vWorldBitangent);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDirWorld);

  // Sample planetary maps (RGBA8 upload -> explicit linear decode for WebGL2 consistency)
  vec3 dayAlbedo = srgbToLinear(texture2D(uDayMap, vUv).rgb);
  vec3 nightLinear = srgbToLinear(texture2D(uNightMap, vUv).rgb);
  float oceanMask = smoothstep(0.25, 0.78, texture2D(uSpecularMap, vUv).r);

  // Tangent-space terrain normal map + GEBCO macro elevation gradient (hardware RepeatWrapping avoids fract() mip seam)
  vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
  vec2 texel = vec2(1.0 / 4096.0, 1.0 / 2048.0);
  float hL = max(0.0, texture2D(uElevationMap, vec2(vUv.x - texel.x, vUv.y)).r - uSeaLevel);
  float hR = max(0.0, texture2D(uElevationMap, vec2(vUv.x + texel.x, vUv.y)).r - uSeaLevel);
  float hD = max(0.0, texture2D(uElevationMap, vec2(vUv.x, clamp(vUv.y - texel.y, 0.001, 0.999))).r - uSeaLevel);
  float hU = max(0.0, texture2D(uElevationMap, vec2(vUv.x, clamp(vUv.y + texel.y, 0.001, 0.999))).r - uSeaLevel);

  float reliefBoost = mix(0.25, 1.0 + uDisplacementScale * 38.0, uTerrainRelief);
  vec2 macroSlope = vec2(hL - hR, hD - hU) * (12.0 * uTerrainRelief);

  vec3 landNormalTangent = normalize(vec3(
    mapN.x * (2.6 * reliefBoost) + macroSlope.x,
    mapN.y * (2.6 * reliefBoost) + macroSlope.y,
    1.0
  ));

  // Animated multi-octave ocean wave micro-normal for sun-glint shimmer
  vec3 wavePos1 = P * 65.0 + vec3(uTime * 0.045, -uTime * 0.025, uTime * 0.03);
  vec3 wavePos2 = P * 140.0 + vec3(-uTime * 0.06, uTime * 0.04, -uTime * 0.05);
  float w1 = noise3D(wavePos1) - 0.5;
  float w2 = noise3D(wavePos2) - 0.5;
  float w3 = noise3D(wavePos1 + vec3(0.37, 0.19, 0.53)) - 0.5;
  vec3 oceanNormalTangent = normalize(vec3((w1 + w2 * 0.55) * 0.09, (w3 - w2 * 0.5) * 0.09, 1.0));

  vec3 finalTangentN = normalize(mix(landNormalTangent, oceanNormalTangent, oceanMask));
  vec3 N = normalize(T * finalTangentN.x + B * finalTangentN.y + Ngeom * finalTangentN.z);

  float NdotLgeom = dot(Ngeom, L);
  float NdotL = dot(N, L);
  float NdotV = max(dot(N, V), 0.001);
  float geomNdotV = max(dot(Ngeom, V), 0.001);

  // Real-time geometric cloud shadow projection from concentric cloud shell (R = uCloudRadius)
  float cloudShadow = 1.0;
  float overheadCloud = 0.0;
  if (uCloudsEnabled > 0.5) {
    float overheadShear = (1.0 - uIsLiveClouds) * sin(vUv.y * 12.566 + uTime * 0.03) * 0.0007;
    vec2 cloudUv = vec2(vUv.x + uCloudOffset + overheadShear, vUv.y);
    overheadCloud = calibrateCloudDensity(texture2D(uCloudsMap, cloudUv).r, abs(P.y), uIsLiveClouds);

    if (uCloudShadowsEnabled > 0.5 && NdotLgeom > -0.05) {
      vec3 sunLocal = normalize(uSunDirLocal);
      float rSq = dot(vLocalPos, vLocalPos);
      float cloudRSq = uCloudRadius * uCloudRadius;
      float tHit = 0.0;
      if (rSq < cloudRSq) {
        float b = dot(vLocalPos, sunLocal);
        float c = rSq - cloudRSq;
        float disc = max(b * b - c, 0.0);
        tHit = -b + sqrt(disc);
      }
      vec3 cloudHitDir = normalize(vLocalPos + sunLocal * tHit);
      vec2 hitEquirect = dirToEquirectUv(cloudHitDir);
      // Unwrap longitude delta relative to continuous vUv.x so hardware RepeatWrapping has zero seam mip spike
      float deltaU = hitEquirect.x - fract(vUv.x);
      deltaU -= floor(deltaU + 0.5);
      float shadowShear = (1.0 - uIsLiveClouds) * sin(hitEquirect.y * 12.566 + uTime * 0.03) * 0.0007;
      vec2 shadowUv = vec2(vUv.x + deltaU + uCloudOffset + shadowShear, hitEquirect.y);

      // Soft 3-tap cloud shadow blur calibrated to match both 8K NASA and live EUMETSAT IR clouds
      float hitAbsLat = abs(cloudHitDir.y);
      float s0 = calibrateCloudDensity(texture2D(uCloudsMap, shadowUv).r, hitAbsLat, uIsLiveClouds);
      float s1 = calibrateCloudDensity(texture2D(uCloudsMap, vec2(shadowUv.x + 0.0005, clamp(shadowUv.y + 0.0004, 0.001, 0.999))).r, hitAbsLat, uIsLiveClouds);
      float s2 = calibrateCloudDensity(texture2D(uCloudsMap, vec2(shadowUv.x - 0.0005, clamp(shadowUv.y - 0.0004, 0.001, 0.999))).r, hitAbsLat, uIsLiveClouds);
      float shadowDensity = (s0 * 0.5 + s1 * 0.25 + s2 * 0.25);
      float shadowFade = smoothstep(-0.02, 0.14, NdotLgeom);
      cloudShadow = 1.0 - shadowDensity * 0.48 * shadowFade;
    }
  }

  // Analytical lunar umbra & penumbra shadow during solar eclipses
  float eclipseObscuration = computeSolarEclipseObscuration(vWorldPos, L);
  float eclipseLight = mix(1.0, 0.014, eclipseObscuration);
  float eclipseSky = mix(1.0, 0.07, eclipseObscuration * eclipseObscuration);

  // Physically-inspired Rayleigh atmospheric twilight extinction across the terminator
  float dayFactor = smoothstep(-0.14, 0.22, NdotLgeom);
  // Gate direct solar diffuse by geometric horizon visibility so night-side terrain normals never leak sunlight
  float horizonSunVis = smoothstep(-0.08, 0.06, NdotLgeom);
  float diffuseTerm = max(NdotL, 0.0) * horizonSunVis;
  // Subtle wrap near terminator for atmospheric scattered sky light
  float scatteredWrap = clamp((NdotL + 0.12) / 1.12, 0.0, 1.0);
  float twDist = (NdotLgeom - 0.015) / 0.125;
  float twilightBand = exp(-(twDist * twDist)) * uAtmosphereEnabled;

  // Sunlight turns warm golden-crimson as airmass increases toward the terminator
  float airmass = clamp(1.0 - smoothstep(-0.04, 0.36, NdotLgeom), 0.0, 1.0);
  float airmassCurve = airmass > 0.0 ? pow(airmass, 1.35) : 0.0;
  vec3 sunColor = mix(vec3(1.04, 1.01, 0.98), vec3(1.30, 0.46, 0.16), airmassCurve * uAtmosphereEnabled);

  // Rich NASA Blue Marble sapphire water scattering + vibrant sunlit continents
  vec3 oceanScatter = vec3(0.014, 0.056, 0.155) * oceanMask * diffuseTerm * (0.45 + 0.55 * cloudShadow);
  vec3 surfaceAlbedo = mix(dayAlbedo * 1.18, dayAlbedo * vec3(0.95, 1.06, 1.24), oceanMask * 0.55);
  vec3 diffuseLight = (surfaceAlbedo * (sunColor * diffuseTerm * 1.62 * cloudShadow) + oceanScatter) * eclipseLight;

  // Warm atmospheric twilight scatter glow right across sunrise/sunset landscapes + subtle 360° umbral rim glow
  vec3 twilightGlow = surfaceAlbedo * vec3(0.46, 0.18, 0.08) * twilightBand * (0.45 + 0.55 * cloudShadow) * eclipseSky;
  float eclipseHorizon = smoothstep(0.62, 0.94, eclipseObscuration) *
    (1.0 - smoothstep(0.95, 1.0, eclipseObscuration) * 0.72) *
    max(NdotLgeom, 0.0) * uAtmosphereEnabled;
  twilightGlow += surfaceAlbedo * vec3(0.20, 0.085, 0.032) * eclipseHorizon;

  // Cool blue hemispherical sky fill on sunlit slopes + deep cosmic night floor
  vec3 skyFill = surfaceAlbedo * vec3(0.048, 0.095, 0.19) * scatteredWrap * dayFactor * uAtmosphereEnabled * eclipseSky;
  vec3 nightAmbient = surfaceAlbedo * vec3(0.002, 0.0035, 0.008);

  // Ocean specular sun-glint (dual-lobe GGX: sharp sun glint + wider atmospheric sky sheen)
  vec3 specular = vec3(0.0);
  if (oceanMask > 0.01) {
    if (NdotLgeom > -0.05) {
      vec3 halfVec = L + V;
      float halfLenSq = dot(halfVec, halfVec);
      if (halfLenSq > 1e-8) {
        vec3 H = halfVec * inversesqrt(halfLenSq);
        float NdotH = max(dot(N, H), 0.0);
        float VdotH = max(dot(V, H), 0.0);
        float fresnel = schlickFresnel(VdotH, 0.025);

        float Dsharp = distributionGGX(NdotH, 0.15);
        float Dwide = distributionGGX(NdotH, 0.40);
        float specEnergy = (Dsharp * 0.045 + Dwide * 0.14) * fresnel * max(NdotL, 0.0);
        float sunVis = smoothstep(-0.04, 0.12, NdotLgeom);
        specular = min(sunColor * specEnergy * oceanMask * cloudShadow * sunVis * eclipseLight * 2.4, vec3(8.0));
      }
    }

    // Grazing sky reflection across ocean limbs (already smoothly faded by dayFactor across twilight)
    float limbFresnel = schlickFresnel(NdotV, 0.02);
    specular += vec3(0.14, 0.36, 0.72) * limbFresnel * oceanMask * dayFactor * uAtmosphereEnabled * eclipseSky * 0.38;
  }

  // Subtle aerial perspective / Rayleigh in-scattering toward Earth's sunlit limb
  float invLimb = clamp(1.0 - geomNdotV, 0.0, 1.0);
  float fresnelLimb = invLimb > 0.0 ? pow(invLimb, 3.2) : 0.0;
  vec3 limbColor = mix(vec3(0.18, 0.48, 0.98), vec3(0.95, 0.42, 0.16), twilightBand * 0.85);
  vec3 aerialScatter = limbColor * fresnelLimb * (dayFactor * 0.45 + twilightBand * 0.30) * uAtmosphereEnabled * eclipseSky;

  // NASA Black Marble 8K night city lights (linear-space floor removal preserving medium towns & bright cores)
  vec3 cityEmission = vec3(0.0);
  if (uCityLightsEnabled > 0.5) {
    float eclipseNight = smoothstep(0.92, 1.0, eclipseObscuration) * 0.55;
    float nightMask = max(1.0 - smoothstep(-0.14, 0.08, NdotLgeom), eclipseNight);
    // In linear space, unlit SSS background is ~0.002 R, 0.003 G, 0.011 B; real cities have strong R+G radiance
    float warmR = max(nightLinear.r - 0.0035, 0.0);
    float warmG = max(nightLinear.g - 0.0045, 0.0);
    float cityIntensity = warmR * 0.62 + warmG * 0.38;
    float cityRamp = smoothstep(0.002, 0.55, cityIntensity);
    float cityShape = cityRamp > 0.0 ? pow(cityRamp, 0.72) : 0.0;
    vec3 cityTint = mix(vec3(1.0, 0.54, 0.16), vec3(1.0, 0.88, 0.64), smoothstep(0.04, 0.42, cityIntensity));
    float cloudAtten = mix(1.0, 1.0 - smoothstep(0.18, 0.86, overheadCloud) * 0.46, uCloudsEnabled);
    // HDR peak pushes megacity cores > 1.0 so UnrealBloomPass renders natural warm halos on hardware GPUs
    cityEmission = cityTint * (cityShape * 2.35 + cityIntensity * 1.95) * nightMask * cloudAtten;
  }

  vec3 color = diffuseLight + twilightGlow + skyFill + nightAmbient + specular + aerialScatter + cityEmission;

  // 15° graticule in Earth-fixed UVs. Evaluate pixel widths before wrapping so
  // the line thickness stays stable across the date line and while zooming.
  if (uGrid > 0.5) {
    vec2 cell = (vUv - 0.5) * vec2(24.0, 12.0);
    vec2 pixels = max(fwidth(cell), vec2(0.00001));
    vec2 dist = abs(fract(cell + 0.5) - 0.5) / pixels;
    vec2 lines = (1.0 - smoothstep(vec2(0.0), vec2(1.1), dist)) *
                 (1.0 - smoothstep(vec2(0.15), vec2(0.5), pixels));
    vec2 axis = abs(cell) / pixels;
    float major = 1.0 - smoothstep(0.2, 1.4, min(axis.x, axis.y));
    float alpha = max(max(lines.x, lines.y) * 0.32, major * 0.75);
    color = mix(color, vec3(0.16, 0.67, 0.96), alpha * smoothstep(0.02, 0.2, geomNdotV));
  }

  gl_FragColor = vec4(color, 1.0);
}
