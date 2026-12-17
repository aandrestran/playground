import { describe, expect, it } from 'vitest';
import { getLocationById, coordinateToLocation } from '@/data/locations';
import { JOURNEYS } from '@/data/journeys';
import { addRecentSearch, clearRecentSearches } from '@/ui/search/recents';
import type { StorageLike } from '@/ui/locationStorage';
import {
  loadSavedPlaces, MAX_SAVED_PLACES, placeForInspection, samePlace, SAVED_PLACES_KEY, updateSavedPlaces,
} from '@/ui/explore/savedPlaces';

function storageForTest(): StorageLike {
  const values = new Map<string, string>();
  return {
    setItem: (k, v) => values.set(k, v),
    getItem: (k) => values.get(k) ?? null,
    removeItem: (k) => values.delete(k),
  };
}

const tokyo = getLocationById('tokyo')!;
const paris = getLocationById('paris')!;

describe('saved places', () => {
  it('rehydrates the latest bookmarks separately from recent searches', () => {
    const storage = storageForTest();
    addRecentSearch(paris, [], storage);
    const first = updateSavedPlaces([], tokyo, true, storage);
    updateSavedPlaces(first.places, paris, true, storage);
    clearRecentSearches(storage);
    const saved = loadSavedPlaces(storage);
    expect(saved.map((p) => p.id)).toEqual(['paris', 'tokyo']);
    updateSavedPlaces(saved, tokyo, false, storage);
    expect(loadSavedPlaces(storage).map((p) => p.id)).toEqual(['paris']);
    updateSavedPlaces([paris], paris, false, storage);
    expect(storage.getItem(SAVED_PLACES_KEY)).toBeNull();
  });

  it('deduplicates a global result for a curated place and removes either version', () => {
    const storage = storageForTest();
    const remote = { ...tokyo, id: 'remote-tokyo', source: 'remote' as const };
    expect(samePlace(tokyo, remote)).toBe(true);
    const result = updateSavedPlaces([tokyo], remote, true, storage);
    expect(result.places).toHaveLength(1);
    expect(loadSavedPlaces(storage)[0].source).toBe('remote');
    expect(updateSavedPlaces(result.places, tokyo, false, storage).places).toHaveLength(0);
  });

  it('keeps the exact position for a surface pick even if its nearby title changes', () => {
    const point = { lat: 0.0000123, lon: -138.0001201 };
    const picked = placeForInspection(point, 'Nearby island');
    expect(picked).toMatchObject({ ...point, name: 'Nearby island', source: 'coordinates' });
    expect(samePlace(picked, placeForInspection(point))).toBe(true);
    expect(samePlace(picked, { ...picked, id: 'different' })).toBe(false);
    expect(placeForInspection({ ...point, matchedLocation: tokyo })).toBe(tokyo);
  });

  it('ignores malformed data, duplicate ids and invalid stored thumbnail URLs', () => {
    const storage = storageForTest();
    storage.setItem(SAVED_PLACES_KEY, '{');
    expect(loadSavedPlaces(storage)).toEqual([]);
    storage.setItem(SAVED_PLACES_KEY, JSON.stringify([
      null, { ...tokyo, lat: 120 }, { ...paris, thumbnailUrl: 'https://example.org/img.jpg' }, paris,
    ]));
    const saved = loadSavedPlaces(storage);
    expect(saved).toHaveLength(1);
    expect(saved[0].thumbnailUrl).toBeUndefined();
  });

  it('keeps an in-memory list when storage is unavailable and explains the limitation', () => {
    const blocked = () => { throw new Error('storage unavailable'); };
    const storage = { getItem: blocked, setItem: blocked, removeItem: blocked };
    expect(loadSavedPlaces(storage)).toEqual([]);
    const result = updateSavedPlaces([], paris, true, storage);
    expect(result.places[0].id).toBe('paris');
    expect(result.message).toMatch(/this tab only/);
    expect(updateSavedPlaces(result.places, paris, false, null).places).toHaveLength(0);
  });

  it('preserves existing bookmarks at capacity and lets the user make room', () => {
    const storage = storageForTest();
    const full = Array.from({ length: MAX_SAVED_PLACES }, (_, i) => coordinateToLocation(1, i));
    const result = updateSavedPlaces(full, paris, true, storage);
    expect(result.places).toEqual(full);
    expect(result.message).toMatch(/make room/);
    const fewer = updateSavedPlaces(full, full[0], false, storage);
    expect(updateSavedPlaces(fewer.places, paris, true, storage).places[0].id).toBe('paris');
  });
});

describe('guided journeys', () => {
  it('uses distinct routes and real, reachable catalog stops in every guide', () => {
    expect(new Set(JOURNEYS.map((journey) => journey.id)).size).toBe(JOURNEYS.length);
    for (const journey of JOURNEYS) {
      expect(journey.stops.length).toBeGreaterThanOrEqual(3);
      expect(new Set(journey.stops.map(({ place }) => place.id)).size).toBe(journey.stops.length);
      for (const { place, note } of journey.stops) {
        expect(getLocationById(place.id)).toBe(place);
        expect(note.length).toBeGreaterThan(0);
      }
    }
  });
});
