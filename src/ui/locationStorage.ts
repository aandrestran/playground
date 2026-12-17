import { readGeoLocation } from '@/services/placeSearchService';
import type { GeoLocation } from '@/types/terra';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadLocations(
  key: string,
  limit: number,
  isSame: (a: GeoLocation, b: GeoLocation) => boolean,
  storage: StorageLike | null = getDefaultStorage(),
): GeoLocation[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: GeoLocation[] = [];
    for (const entry of parsed) {
      const clean = readGeoLocation(entry);
      if (!clean) continue;
      if (out.some((existing) => isSame(existing, clean))) continue;
      out.push(clean);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}
