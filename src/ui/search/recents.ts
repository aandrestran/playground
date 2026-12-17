import { foldText } from '@/data/locations';
import { haversineDistanceKm } from '@/engine/math/geo';
import type { GeoLocation } from '@/types/terra';
import { getDefaultStorage, loadLocations, sanitizeStoredLocation, type StorageLike } from '@/ui/locationStorage';

export { sanitizeStoredLocation as sanitizeRecentLocation, type StorageLike };

export const RECENT_SEARCHES_KEY = 'terra:recent-searches:v1';
export const MAX_RECENT_SEARCHES = 6;

function isSameRecent(a: GeoLocation, b: GeoLocation): boolean {
  if (a.id === b.id) return true;
  if (a.wikiTitle && b.wikiTitle && foldText(a.wikiTitle) === foldText(b.wikiTitle)) return true;
  if (a.wikidataId && b.wikidataId && a.wikidataId === b.wikidataId) return true;
  const fa = foldText(a.name);
  const fb = foldText(b.name);
  if (fa && fb && fa === fb && haversineDistanceKm(a.lat, a.lon, b.lat, b.lon) <= 25) {
    return true;
  }
  return false;
}

/** Loads up to MAX_RECENT_SEARCHES sanitized GeoLocation entries from storage (safe on private mode / corrupt JSON). */
export function loadRecentSearches(storage: StorageLike | null = getDefaultStorage()): GeoLocation[] {
  return loadLocations(RECENT_SEARCHES_KEY, MAX_RECENT_SEARCHES, isSameRecent, storage);
}

/** Prepends a location, deduplicating & capping to MAX_RECENT_SEARCHES, and persists safely to storage. */
export function addRecentSearch(
  location: GeoLocation,
  existing?: GeoLocation[],
  storage: StorageLike | null = getDefaultStorage(),
): GeoLocation[] {
  const clean = sanitizeStoredLocation(location);
  const current = existing ?? loadRecentSearches(storage);
  if (!clean) return current.slice(0, MAX_RECENT_SEARCHES);

  const next = [clean, ...current.filter((item) => !isSameRecent(item, clean))].slice(0, MAX_RECENT_SEARCHES);
  if (storage) {
    try {
      storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Ignore QuotaExceededError / SecurityError in private browsing.
    }
  }
  return next;
}

/** Clears all persisted recent searches safely. */
export function clearRecentSearches(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}
