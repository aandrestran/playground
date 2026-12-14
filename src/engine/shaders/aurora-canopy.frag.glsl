precision highp float;

#define PI 3.14159265359
#define TWO_PI 6.28318530718

uniform float uTime;
uniform vec3 uSunDirWorld;
uniform sampler2D uOvationMap;
uniform float uKpIndex;
uniform float uLayerHeight; // 0.10 (lower 100 km) .. 0.88 (upper 360 km)
uniform float uShellWeight; // Normalizes total brightness between 4-shell software and 6-shell hardware

varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    v += amp * noise2D(p);
    p = p * 2.07 + vec2(13.4, 29.1);
    amp *= 0.5;
  }
  return v;
}

vec2 dirToOvationUv(vec3 d) {
  float lon = dot(d.xz, d.xz) > 1e-12 ? atan(-d.z, d.x) : 0.0;
  float lat = asin(clamp(d.y, -1.0, 1.0));
  float u = fract(lon / TWO_PI + 0.5 + 0.5 / 360.0);
  float v = (lat / PI + 0.5) * (180.0 / 181.0) + 0.5 / 181.0;
  return vec2(u, clamp(v, 0.002, 0.998));
}

void main() {
  vec3 P = normalize(vLocalDir);
  vec2 ovUv = dirToOvationUv(P);
  float prob = texture2D(uOvationMap, ovUv).r;
  if (prob < 0.014) discard;

  // Polar-projection coordinates prevent longitude pinching near the poles
  vec2 polarPlane = P.xz * 9.0;
  float drift = uTime * 0.055;
  float n1 = fbm(polarPlane + vec2(drift, -drift * 0.7) + uLayerHeight * 0.42);
  float n2 = fbm(polarPlane * 2.6 - vec2(drift * 1.35, drift * 0.95));
  float ribbons = smoothstep(0.22, 0.86, n1 * 0.62 + n2 * 0.52);

  // Calibrated logarithmic response: quiet real-time arcs (5-15% over Norway/Iceland) glow vividly
  // in emerald-teal while G2-G5 geomagnetic storms expand equatorward with intense crimson tops.
  float ovationMask = smoothstep(0.016, 0.055, prob);
  float ovationLog = log(1.0 + prob * 52.0) / log(53.0);
  float kpBoost = clamp(0.92 + uKpIndex * 0.14, 0.92, 2.05);
  float liveSignal = ovationMask * mix(ovationLog, prob, 0.15) * kpBoost;

  // Vertical altitude emission profile across stacked volumetric shells
  float h = uLayerHeight;
  float lowerEdge = smoothstep(0.0, 0.16, h);
  float upperBase = 1.0 - smoothstep(0.18, 1.0, h);
  float upperFade = upperBase > 0.0 ? pow(upperBase, 1.15) : 0.0;
  float altWeight = lowerEdge * upperFade;

  // Authentic oxygen 557.7 nm emerald base transitioning to 630.0 nm upper crimson/magenta
  float stormRedBoost = smoothstep(0.22, 0.75, prob) * 0.70;
  vec3 oxygenGreen = vec3(0.10, 1.18, 0.52);
  vec3 tealMid = vec3(0.08, 0.95, 0.78);
  vec3 crimsonTop = vec3(0.96, 0.18, 0.52) * (1.0 + stormRedBoost);

  vec3 spectral = mix(oxygenGreen, tealMid, smoothstep(0.16, 0.50, h));
  spectral = mix(spectral, crimsonTop, smoothstep(0.46 - stormRedBoost * 0.12, 0.84, h));

  // Auroras shine brightly across the polar night and vanish in direct sunlight
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDirWorld);
  float nightVisibility = 1.0 - smoothstep(-0.16, 0.10, dot(N, L));

  // Slightly richer optical depth when looking obliquely through stacked shells
  vec3 V = normalize(cameraPosition - vWorldPos);
  float obliqueBoost = mix(1.30, 0.84, clamp(abs(dot(N, V)), 0.0, 1.0));

  float alpha = clamp(
    liveSignal * (0.48 + 0.52 * ribbons) * altWeight * nightVisibility * obliqueBoost * uShellWeight,
    0.0,
    0.76
  );
  if (alpha < 0.004) discard;

  // AdditiveBlending (SRC_ALPHA, ONE) multiplies rgb by alpha once, preserving 2-shell vs 6-shell normalization
  vec3 color = spectral * 1.15;
  gl_FragColor = vec4(color, alpha);
}
