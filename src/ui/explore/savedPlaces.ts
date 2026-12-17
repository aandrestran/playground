import { coordinateToLocation, foldText } from '@/data/locations';
import type { GeoLocation, SurfaceInspection } from '@/types/terra';
import { readGeoLocation } from '@/services/placeSearchService';
import { getDefaultStorage, loadLocations, type StorageLike } from '@/ui/locationStorage';

export const SAVED_PLACES_KEY = 'terra:saved-places:v1';
export const MAX_SAVED_PLACES = 100;

export function placeForInspection(inspection: Pick<SurfaceInspection, 'lat' | 'lon' | 'matchedLocation'>, title?: string): GeoLocation {
  if (inspection.matchedLocation) return inspection.matchedLocation;
  const point = coordinateToLocation(inspection.lat, inspection.lon);
  // A nearby Wikipedia title is useful as a label. Preserve the point the user picked.
  return { ...point, name: title || point.name, lat: inspection.lat, lon: inspection.lon };
}

export function samePlace(a: GeoLocation, b: GeoLocation): boolean {
  if (a.id === b.id) return true;
  if (a.source === 'coordinates' || b.source === 'coordinates') return false;
  if (a.wikidataId && b.wikidataId) return a.wikidataId === b.wikidataId;
  return Boolean(a.wikiTitle && b.wikiTitle && foldText(a.wikiTitle) === foldText(b.wikiTitle));
}

export function loadSavedPlaces(storage?: StorageLike | null): GeoLocation[] {
  return loadLocations(SAVED_PLACES_KEY, MAX_SAVED_PLACES, samePlace, storage);
}

export function updateSavedPlaces(
  places: GeoLocation[],
  location: GeoLocation,
  save: boolean,
  storage: StorageLike | null = getDefaultStorage(),
) {
  const clean = readGeoLocation(location);
  if (!clean) return { places, message: 'Unable to save this place' };
  const others = places.filter((place) => !samePlace(place, clean));
  if (save && others.length >= MAX_SAVED_PLACES) {
    return { places, message: 'Remove a saved place to make room' };
  }
  const next = save ? [clean, ...others] : others;
  if (storage) {
    try {
      if (next.length) storage.setItem(SAVED_PLACES_KEY, JSON.stringify(next));
      else storage.removeItem(SAVED_PLACES_KEY);
      return { places: next, message: save ? 'Saved to Layers → Explore' : 'Removed from saved places' };
    } catch {
      // Keep changes available in this tab even if storage is blocked or full.
    }
  }
  return { places: next, message: save ? 'Saved in this tab only' : 'Removed in this tab only' };
}
