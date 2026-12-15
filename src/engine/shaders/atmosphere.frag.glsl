precision highp float;

#define PI 3.14159265359
#define PRIMARY_STEPS 8
#define LIGHT_STEPS 4

uniform vec3 uSunDirWorld;
uniform vec3 uEarthCenter;
uniform float uPlanetRadius;
uniform float uAtmoRadius;
uniform float uIntensity;

varying vec3 vWorldPos;

vec2 raySphereIntersect(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  vec3 closest = ro - rd * b;
  float d = r * r - dot(closest, closest);
  if (d < 0.0) return vec2(1e5, -1e5);
  float s = sqrt(d);
  return vec2(-b - s, -b + s);
}

void main() {
  vec3 ro = cameraPosition - uEarthCenter;
  vec3 rd = normalize(vWorldPos - cameraPosition);
  vec3 sunDir = normalize(uSunDirWorld);

  vec2 atmoHit = raySphereIntersect(ro, rd, uAtmoRadius);
  if (atmoHit.x > atmoHit.y || atmoHit.y < 0.0) discard;

  float tStart = max(0.0, atmoHit.x);
  float tEnd = atmoHit.y;

  // Clip ray against planet surface so atmosphere wraps cleanly around limb and in front of planet
  vec2 planetHit = raySphereIntersect(ro, rd, uPlanetRadius);
  bool hitsPlanet = planetHit.x <= planetHit.y && planetHit.x > 0.0 && planetHit.x < tEnd;
  if (hitsPlanet) {
    tEnd = planetHit.x;
  }

  float thickness = uAtmoRadius - uPlanetRadius;
  float hr = thickness * 0.22; // Rayleigh scale height
  float hm = thickness * 0.065; // Mie aerosol scale height

  // Physically proportional Rayleigh (wavelength^-4) & Mie scattering coefficients
  vec3 betaR = vec3(5.8, 13.5, 33.1) * (1.0 / thickness) * 0.052;
  vec3 betaM = vec3(21.0) * (1.0 / thickness) * 0.011;

  float dt = (tEnd - tStart) / float(PRIMARY_STEPS);
  float odR = 0.0;
  float odM = 0.0;
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);

  for (int i = 0; i < PRIMARY_STEPS; i++) {
    float t = tStart + (float(i) + 0.5) * dt;
    vec3 p = ro + rd * t;
    float h = max(0.0, length(p) - uPlanetRadius);

    float dR = exp(-h / hr) * dt;
    float dM = exp(-h / hm) * dt;
    odR += dR;
    odM += dM;

    // Secondary light ray toward the Sun
    vec2 lightAtmo = raySphereIntersect(p, sunDir, uAtmoRadius);
    if (lightAtmo.x > lightAtmo.y || lightAtmo.y <= 0.0) {
      continue;
    }
    vec2 lightPlanet = raySphereIntersect(p, sunDir, uPlanetRadius * 0.999);
    if (lightPlanet.x <= lightPlanet.y && lightPlanet.x > 0.0 && lightPlanet.x < lightAtmo.y) {
      continue;
    }

    float lDt = max(0.0, lightAtmo.y) / float(LIGHT_STEPS);
    float lOdR = 0.0;
    float lOdM = 0.0;

    for (int j = 0; j < LIGHT_STEPS; j++) {
      vec3 lp = p + sunDir * ((float(j) + 0.5) * lDt);
      float lh = max(0.0, length(lp) - uPlanetRadius);
      lOdR += exp(-lh / hr) * lDt;
      lOdM += exp(-lh / hm) * lDt;
    }

    vec3 tau = betaR * (odR + lOdR) + betaM * 1.15 * (odM + lOdM);
    vec3 attenuation = exp(-tau);

    sumR += attenuation * dR;
    sumM += attenuation * dM;
  }

  float mu = dot(rd, sunDir);
  float phaseR = 0.0596831 * (1.0 + mu * mu);
  float g = 0.78;
  float g2 = g * g;
  float phaseM = 0.1193662 * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 0.001), 1.5));

  vec3 scatter = (sumR * betaR * phaseR + sumM * betaM * phaseM) * 14.5 * uIntensity;

  // Keep disk interior subtle so crisp 8K continents stay vibrant while the horizon limb glows cinematically
  if (hitsPlanet) {
    scatter *= 0.16;
  } else {
    scatter *= 1.05;
  }

  // Output alpha = 1.0 under AdditiveBlending (SRC_ALPHA, ONE) so dim scattering is added linearly without alpha^2 attenuation
  gl_FragColor = vec4(scatter, 1.0);
}
