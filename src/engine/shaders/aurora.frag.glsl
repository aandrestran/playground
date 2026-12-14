precision highp float;

#define PI 3.14159265359
#define TWO_PI 6.28318530718

uniform float uTime;
uniform vec3 uSunDirWorld;
uniform float uIntensity;
uniform sampler2D uOvationMap;
uniform float uUseLiveOvation;
uniform float uKpIndex;

varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vCurtainPhase;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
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
  for (int i = 0; i < 4; i++) {
    v += amp * noise2D(p);
    p = p * 2.03 + vec2(17.1, 31.7);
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
  // Seamless periodic angle along the oval ring
  float angle = vUv.x * TWO_PI;
  vec2 ringCoord = vec2(cos(angle), sin(angle));

  // Fine vertical magnetic field-line rays drifting slowly around the oval
  float rays1 = fbm(ringCoord * 7.5 + vec2(uTime * 0.09, -uTime * 0.06) + vCurtainPhase * 4.0);
  float rays2 = fbm(ringCoord * 19.0 + vec2(-uTime * 0.14, uTime * 0.11) + vUv.y * 0.55);
  float patches = smoothstep(0.32, 0.78, fbm(ringCoord * 2.6 + vec2(uTime * 0.035, vCurtainPhase * 2.1)));

  float rayBase = clamp(rays1 * 0.65 + rays2 * 0.55, 0.0, 1.0);
  float rayPattern = (rayBase > 0.0 ? pow(rayBase, 1.35) : 0.0) * (0.28 + 0.72 * patches);

  // Live NOAA SWPC OVATION probability modulation
  float liveGain = 1.0;
  float stormRedBoost = 0.0;
  if (uUseLiveOvation > 0.5) {
    vec2 ovUv = dirToOvationUv(normalize(vLocalDir));
    float prob = texture2D(uOvationMap, ovUv).r;
    float ovationMask = smoothstep(0.012, 0.048, prob);
    float ovationLog = log(1.0 + prob * 45.0) / log(46.0);
    float kpBoost = clamp(0.85 + uKpIndex * 0.14, 0.85, 1.95);
    liveGain = ovationMask * mix(ovationLog, prob, 0.18) * kpBoost * 1.65;
    stormRedBoost = smoothstep(0.25, 0.75, prob) * 0.65;
  }

  // Vertical altitude emission profile: sharp lower green cutoff -> shimmering upper crimson/violet
  float h = vUv.y;
  float lowerEdge = smoothstep(0.0, 0.14, h);
  float fadeBase = 1.0 - smoothstep(0.16, 1.0, h);
  float upperFade = fadeBase > 0.0 ? pow(fadeBase, 1.35) : 0.0;
  float verticalEnvelope = lowerEdge * upperFade;

  // Authentic emission spectrum: 557.7 nm atomic oxygen emerald -> 630.0 nm upper crimson/magenta
  vec3 oxygenGreen = vec3(0.12, 1.15, 0.52);
  vec3 tealMid = vec3(0.08, 0.92, 0.78);
  vec3 crimsonTop = vec3(0.95, 0.18, 0.50) * (1.0 + stormRedBoost);
  vec3 nitrogenViolet = vec3(0.38, 0.28, 1.0);

  vec3 spectral = mix(oxygenGreen, tealMid, smoothstep(0.14, 0.46, h));
  spectral = mix(spectral, crimsonTop, smoothstep(0.45 - stormRedBoost * 0.12, 0.82, h));
  spectral += nitrogenViolet * smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.12, 0.25, h)) * 0.5;

  // Auroras glow intensely in polar night and vanish in direct sunlight
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDirWorld);
  float NdotL = dot(N, L);
  float nightVisibility = 1.0 - smoothstep(-0.16, 0.10, NdotL);

  // Vertical curtains soar vividly at oblique/limb angles and gently soften when viewed edge-on from straight above
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewFade = mix(1.0, 0.24, smoothstep(0.42, 0.95, abs(dot(N, V))));

  float alpha = clamp(rayPattern * verticalEnvelope * nightVisibility * viewFade * uIntensity * liveGain, 0.0, 1.0);
  if (alpha < 0.005) discard;

  // AdditiveBlending (SRC_ALPHA, ONE) multiplies rgb by alpha once; output un-premultiplied HDR spectral intensity
  vec3 color = spectral * 1.55;
  gl_FragColor = vec4(color, alpha);
}
