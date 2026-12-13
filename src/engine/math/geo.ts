import * as THREE from 'three';

export const EARTH_RADIUS_KM = 6371.0;
export const EARTH_OBLIQUITY_DEG = 23.4393;
export const EARTH_OBLIQUITY_RAD = THREE.MathUtils.degToRad(EARTH_OBLIQUITY_DEG);

/**
 * Normalize longitude in degrees to [-180, 180].
 */
export function normalizeLongitude(lonDeg: number): number {
  let lon = ((lonDeg + 180) % 360 + 360) % 360 - 180;
  if (lon === -180 && lonDeg > 0) lon = 180;
  return lon;
}

/**
 * Convert geodetic latitude & longitude (degrees) to Earth-fixed Three.js local coordinates.
 * Matches Three.js SphereGeometry UV layout where u = 0.5 (Prime Meridian, lon = 0°) lies on +X,
 * lon = +90°E lies on -Z, lon = -90°W lies on +Z, and +90°N lies on +Y.
 */
export function latLonToVector3(
  latDeg: number,
  lonDeg: number,
  radius = 1.0,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  const cosLat = Math.cos(lat);
  target.set(
    radius * cosLat * Math.cos(lon),
    radius * Math.sin(lat),
    -radius * cosLat * Math.sin(lon),
  );
  return target;
}

/**
 * Inverse of latLonToVector3: converts an Earth-fixed local Three.js vector to geodetic lat/lon in degrees.
 */
export function vector3ToLatLon(vec: THREE.Vector3): { lat: number; lon: number } {
  const r = vec.length();
  if (r === 0) return { lat: 0, lon: 0 };
  const clampedY = THREE.MathUtils.clamp(vec.y / r, -1, 1);
  const lat = THREE.MathUtils.radToDeg(Math.asin(clampedY));
  const lon = THREE.MathUtils.radToDeg(Math.atan2(-vec.z, vec.x));
  return { lat, lon: normalizeLongitude(lon) };
}

/**
 * Convert right-handed celestial equatorial / ECI Cartesian coordinates
 * (X = Vernal Equinox, Y = RA 6h, Z = Celestial North Pole)
 * into Three.js right-handed Y-up equatorial coordinates.
 */
export function eqjToThree(
  x: number,
  y: number,
  z: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(x, z, -y);
}

/**
 * Convert Right Ascension (hours, 0..24) and Declination (degrees, -90..90)
 * to a Three.js unit vector in the equatorial inertial frame.
 */
export function raDecToThree(
  raHours: number,
  decDeg: number,
  radius = 1.0,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const raRad = THREE.MathUtils.degToRad(raHours * 15);
  const decRad = THREE.MathUtils.degToRad(decDeg);
  const cosDec = Math.cos(decRad);
  const xEq = radius * cosDec * Math.cos(raRad);
  const yEq = radius * cosDec * Math.sin(raRad);
  const zEq = radius * Math.sin(decRad);
  return eqjToThree(xEq, yEq, zEq, target);
}

/**
 * Great-circle Haversine distance between two coordinates on Earth in kilometers.
 */
export function haversineDistanceKm(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number,
): number {
  const dLat = THREE.MathUtils.degToRad(lat2Deg - lat1Deg);
  const dLon = THREE.MathUtils.degToRad(lon2Deg - lon1Deg);
  const lat1 = THREE.MathUtils.degToRad(lat1Deg);
  const lat2 = THREE.MathUtils.degToRad(lat2Deg);
  const a =
    Math.sin(dLat * 0.5) * Math.sin(dLat * 0.5) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon * 0.5) * Math.sin(dLon * 0.5);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Format decimal degrees to aerospace DMS string (e.g., 35°40'34" N).
 */
export function formatCoordDMS(
  deg: number,
  posLabel: 'N' | 'E',
  negLabel: 'S' | 'W',
): string {
  const dir = deg >= 0 ? posLabel : negLabel;
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const minFloat = (abs - d) * 60;
  const m = Math.floor(minFloat);
  const s = Math.round((minFloat - m) * 60);
  const adjS = s === 60 ? 0 : s;
  const adjM = s === 60 ? (m + 1) % 60 : m;
  const adjD = s === 60 && m === 59 ? d + 1 : d;
  return `${adjD}°${String(adjM).padStart(2, '0')}'${String(adjS).padStart(2, '0')}" ${dir}`;
}

export function formatCoordDD(
  deg: number,
  posLabel: 'N' | 'E',
  negLabel: 'S' | 'W',
  decimals = 3,
): string {
  const dir = deg >= 0 ? posLabel : negLabel;
  return `${Math.abs(deg).toFixed(decimals)}° ${dir}`;
}
