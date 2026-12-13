import { describe, expect, it } from 'vitest';
import { findNearestLocation, GLOBAL_LOCATIONS, searchLocations } from '@/data/locations';

describe('global locations dataset and search', () => {
  it('contains valid coordinate bounds and unique IDs across all curated entries', () => {
    const ids = new Set<string>();
    expect(GLOBAL_LOCATIONS.length).toBeGreaterThanOrEqual(60);

    for (const loc of GLOBAL_LOCATIONS) {
      expect(ids.has(loc.id)).toBe(false);
      ids.add(loc.id);
      expect(loc.lat).toBeGreaterThanOrEqual(-90);
      expect(loc.lat).toBeLessThanOrEqual(90);
      expect(loc.lon).toBeGreaterThanOrEqual(-180);
      expect(loc.lon).toBeLessThanOrEqual(180);
    }
  });

  it('ranks prefix and exact city/landmark searches first', () => {
    const tokyo = searchLocations('tokyo');
    expect(tokyo[0]?.id).toBe('tokyo');

    const everest = searchLocations('everest');
    expect(everest[0]?.id).toBe('everest');

    const spaceports = searchLocations('spaceport', 10);
    expect(spaceports.length).toBeGreaterThanOrEqual(5);
    expect(spaceports.every((l) => l.category === 'spaceport')).toBe(true);
  });

  it('finds the nearest landmark accurately', () => {
    const nearLondon = findNearestLocation(51.48, 0.0);
    expect(nearLondon.location.id).toBe('london');
    expect(nearLondon.distanceKm).toBeLessThan(15);
  });
});
