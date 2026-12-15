import { MathUtils, Quaternion, Vector3 } from 'three';
import { EARTH_RADIUS_KM, latLonToVector3, vector3ToLatLon } from './math/geo';

/** Position and orbit pivot use the same Earth-fixed frame, independent of sidereal time. */
export interface CameraViewState {
  lat: number;
  lon: number;
  altKm?: number;
  target?: [number, number, number];
}

export function parseViewHash(hash: string): CameraViewState | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const read = (key: string) => {
    const raw = params.get(key)?.trim();
    return raw && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
  };
  const lat = read('lat');
  const lon = read('lon');
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const view: CameraViewState = { lat, lon, altKm: read('alt') };
  const parts = params.get('target')?.split(',');
  if (parts?.length === 3 && parts.every((part) => part.trim() && Number.isFinite(Number(part)))) {
    const [x, y, z] = parts.map(Number);
    // All supported pivots are inside geostationary orbit plus a little clearance.
    if (Math.hypot(x, y, z) <= 8) view.target = [x, y, z];
  }
  return view;
}

export function formatViewHash(view: CameraViewState): string {
  let hash = '#lat=' + view.lat.toFixed(5) + '&lon=' + view.lon.toFixed(5);
  if (view.altKm !== undefined) hash += '&alt=' + Math.round(view.altKm * 1000) / 1000;
  if (view.target) hash += '&target=' + view.target.map((value) => value.toFixed(6)).join(',');
  return hash;
}

export function captureViewState(position: Vector3, target: Vector3, earthRotation: Quaternion): CameraViewState {
  const inverse = earthRotation.clone().invert();
  const { lat, lon } = vector3ToLatLon(position.clone().applyQuaternion(inverse));
  const altKm = (position.length() - 1) * EARTH_RADIUS_KM;
  const view: CameraViewState = { lat, lon, altKm };
  if (target.lengthSq() > 1e-12) view.target = target.clone().applyQuaternion(inverse).toArray();
  return view;
}

/** CameraController expects a target-relative direction and distance, not a geocentric radius. */
export function resolveViewState(view: CameraViewState, earthRotation: Quaternion) {
  const radius = MathUtils.clamp(1 + (view.altKm ?? 14900) / EARTH_RADIUS_KM, 1.12, 40);
  const position = latLonToVector3(view.lat, view.lon, radius).applyQuaternion(earthRotation);
  const target = new Vector3(...(view.target ?? [0, 0, 0])).applyQuaternion(earthRotation);
  if (position.distanceTo(target) < 0.01) target.set(0, 0, 0);
  const direction = position.sub(target);
  const distance = direction.length();
  return { target, direction: direction.normalize(), distance };
}
