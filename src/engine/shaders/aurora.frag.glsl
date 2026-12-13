precision highp float;

uniform float uTime;
uniform vec3 uSunDirWorld;
uniform float uIntensity;

varying vec2 vUv;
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

void main() {
  // Seamless periodic angle along the oval ring
  float angle = vUv.x * 6.28318530718;
  vec2 ringCoord = vec2(cos(angle), sin(angle));

  // Fine vertical magnetic field-line rays drifting slowly around the oval
  float rays1 = fbm(ringCoord * 7.5 + vec2(uTime * 0.09, -uTime * 0.06) + vCurtainPhase * 4.0);
  float rays2 = fbm(ringCoord * 19.0 + vec2(-uTime * 0.14, uTime * 0.11) + vUv.y * 0.55);
  float patches = smoothstep(0.32, 0.78, fbm(ringCoord * 2.6 + vec2(uTime * 0.035, vCurtainPhase * 2.1)));

  float rayBase = clamp(rays1 * 0.65 + rays2 * 0.55, 0.0, 1.0);
  float rayPattern = (rayBase > 0.0 ? pow(rayBase, 1.35) : 0.0) * (0.28 + 0.72 * patches);

  // Vertical altitude emission profile: sharp lower green cutoff -> shimmering upper crimson/violet
  float h = vUv.y;
  float lowerEdge = smoothstep(0.0, 0.14, h);
  float fadeBase = 1.0 - smoothstep(0.16, 1.0, h);
  float upperFade = fadeBase > 0.0 ? pow(fadeBase, 1.35) : 0.0;
  float verticalEnvelope = lowerEdge * upperFade;

  // Authentic emission spectrum: 557.7 nm atomic oxygen emerald -> 630.0 nm upper crimson/magenta
  vec3 oxygenGreen = vec3(0.12, 1.15, 0.52);
  vec3 tealMid = vec3(0.08, 0.92, 0.78);
  vec3 crimsonTop = vec3(0.92, 0.18, 0.48);
  vec3 nitrogenViolet = vec3(0.38, 0.28, 1.0);

  vec3 spectral = mix(oxygenGreen, tealMid, smoothstep(0.14, 0.46, h));
  spectral = mix(spectral, crimsonTop, smoothstep(0.48, 0.84, h));
  spectral += nitrogenViolet * smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.12, 0.25, h)) * 0.5;

  // Auroras glow intensely in polar night and vanish in direct sunlight
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDirWorld);
  float NdotL = dot(N, L);
  float nightVisibility = smoothstep(0.08, -0.18, NdotL);

  // Soften harsh edge-on views slightly while keeping oblique curtains rich
  vec3 V = normalize(cameraPosition - vWorldPos);
  float viewFade = 0.55 + 0.45 * abs(dot(N, V));

  float alpha = clamp(rayPattern * verticalEnvelope * nightVisibility * viewFade * uIntensity, 0.0, 1.0);
  if (alpha < 0.005) discard;

  // Push brightest curtain cores into HDR for subtle bloom
  vec3 color = spectral * alpha * 3.1;
  gl_FragColor = vec4(color, alpha);
}
