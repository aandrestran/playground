import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getLocationById, GLOBAL_LOCATIONS } from '@/data/locations';
import type { GeoLocation } from '@/types/terra';
import { readGeoLocation } from '@/services/placeSearchService';
import { SearchResults } from '@/ui/search/SearchResults';
import {
  addRecentSearch,
  clearRecentSearches,
  loadRecentSearches,
  MAX_RECENT_SEARCHES,
  RECENT_SEARCHES_KEY,
  type StorageLike,
} from '@/ui/search/recents';
import {
  buildHybridSearchResults,
  formatCompactPopulation,
  formatPlaceBadge,
  formatPlaceSubtitle,
  isDuplicateLocation,
  mergeLocalAndRemoteLocations,
  resolveLocationCountryCode,
} from '@/ui/search/searchModel';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

function createThrowingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error('SecurityError: storage disabled');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('SecurityError: storage disabled');
    },
  };
}

function makeLoc(overrides: Partial<GeoLocation> & Pick<GeoLocation, 'id' | 'name' | 'lat' | 'lon'>): GeoLocation {
  return {
    country: 'Japan',
    countryCode: 'JP',
    region: 'Asia',
    category: 'city',
    elevationM: 40,
    summary: 'Test summary',
    source: 'remote',
    ...overrides,
  };
}

describe('hybrid search grouping', () => {
  it('shows Featured places and featured Satellites when query is empty and no recents exist', () => {
    const res = buildHybridSearchResults({ query: '', remoteResults: [], recents: [] });
    expect(res.isEmptyQuery).toBe(true);
    expect(res.coordinateMatch).toBeNull();
    expect(res.groups.map((g) => g.id)).toEqual(['featured', 'satellites']);
    expect(res.groups[0].label).toBe('Featured');
    expect(res.groups[1].label).toBe('Satellites');
    expect(res.groups[1].items.map((i) => (i.kind === 'satellite' ? i.item.noradId : -1))).toEqual([25544, 20580]);
    expect(res.flatResults).toHaveLength(res.groups[0].items.length + res.groups[1].items.length);
  });

  it('shows Recent first on empty query and removes those ids from Featured to prevent duplicates', () => {
    const nyc = getLocationById('nyc')!;
    const tokyo = getLocationById('tokyo')!;
    const res = buildHybridSearchResults({
      query: '   ',
      remoteResults: [],
      recents: [tokyo, nyc],
      featuredLimit: 6,
    });
    expect(res.groups.map((g) => g.id)).toEqual(['recent', 'featured', 'satellites']);
    expect(res.groups[0].items.map((i) => (i.kind === 'location' ? i.item.id : ''))).toEqual(['tokyo', 'nyc']);
    const featuredIds = res.groups[1].items.map((i) => (i.kind === 'location' ? i.item.id : ''));
    expect(featuredIds).not.toContain('nyc');
    expect(featuredIds).not.toContain('tokyo');
    expect(featuredIds).toHaveLength(6);
  });

  it('orders Featured before Global Places and Satellites for standard queries', () => {
    const kyoto = makeLoc({
      id: 'om-1857910',
      name: 'Kyoto',
      wikiTitle: 'Kyoto',
      lat: 35.0116,
      lon: 135.7681,
      population: 1_465_000,
    });
    const tokyoTower = makeLoc({
      id: 'wiki-1234',
      name: 'Tokyo Tower',
      category: 'landmark',
      wikiTitle: 'Tokyo Tower',
      lat: 35.6586,
      lon: 139.7454,
      summary: 'Communications and observation tower in Minato, Tokyo',
    });

    const res = buildHybridSearchResults({
      query: 'Tokyo',
      remoteResults: [tokyoTower, kyoto],
      recents: [],
    });
    expect(res.groups.map((g) => g.id)).toEqual(['featured', 'global']);
    expect(res.groups[0].items[0].kind === 'location' && res.groups[0].items[0].item.id).toBe('tokyo');
    expect(res.groups[1].items.map((i) => (i.kind === 'location' ? i.item.name : ''))).toEqual([
      'Tokyo Tower',
      'Kyoto',
    ]);
  });

  it('keeps exact satellite queries (ISS, Hubble, NORAD ID) pinned at index 0 above remote places', () => {
    const issy = makeLoc({
      id: 'om-9999',
      name: 'Issy-les-Moulineaux',
      country: 'France',
      countryCode: 'FR',
      region: 'Europe',
      lat: 48.824,
      lon: 2.273,
    });

    for (const q of ['ISS', '25544', 'Hubble']) {
      const res = buildHybridSearchResults({
        query: q,
        remoteResults: [issy],
        recents: [],
      });
      expect(res.groups[0].id).toBe('satellites');
      expect(res.flatResults[0].kind).toBe('satellite');
    }
  });

  it('supports diacritic folding and curated aliases in local tier', () => {
    const sao = buildHybridSearchResults({ query: 'Sao Paulo', remoteResults: [], recents: [] });
    expect(sao.flatResults[0].kind === 'location' && sao.flatResults[0].item.id).toBe('sao-paulo');

    const tromso = buildHybridSearchResults({ query: 'Tromso', remoteResults: [], recents: [] });
    expect(tromso.flatResults[0].kind === 'location' && tromso.flatResults[0].item.id).toBe('tromso');

    const ksc = buildHybridSearchResults({ query: 'KSC', remoteResults: [], recents: [] });
    expect(ksc.flatResults[0].kind === 'location' && ksc.flatResults[0].item.id).toBe('ksc');
  });

  it('does not repeat a recent remote place in the Featured group on an empty query', () => {
    const curated = GLOBAL_LOCATIONS[0];
    const remoteTwin: GeoLocation = { ...curated, id: `remote-${curated.id}` };
    const built = buildHybridSearchResults({ query: '', remoteResults: [], recents: [remoteTwin] });
    const featured = built.groups.find((g) => g.id === 'featured');
    expect(featured?.items.some((r) => r.kind === 'location' && r.item.id === curated.id)).toBe(false);
  });
});

describe('coordinate query priority', () => {
  it('places decimal coordinate query in top Coordinates group and suppresses unrelated remote hits', () => {
    const strayRemote = makeLoc({ id: 'om-1', name: 'Random', lat: 10, lon: 20 });
    const res = buildHybridSearchResults({
      query: '35.68, 139.65',
      remoteResults: [strayRemote],
      recents: [],
    });

    expect(res.coordinateMatch).not.toBeNull();
    expect(res.groups.map((g) => g.id)).toEqual(['coordinates']);
    expect(res.groups[0].label).toBe('Coordinates');
    expect(res.flatResults).toHaveLength(1);
    const first = res.flatResults[0];
    expect(first.kind).toBe('location');
    if (first.kind === 'location') {
      expect(first.item.source).toBe('coordinates');
      expect(first.item.lat).toBeCloseTo(35.68, 4);
      expect(first.item.lon).toBeCloseTo(139.65, 4);
    }
  });

  it('parses DMS and hemisphere-swapped coordinates into top Coordinates group', () => {
    const dms = buildHybridSearchResults({
      query: `40°42'51"N 74°0'21"W`,
      remoteResults: [],
      recents: [],
    });
    expect(dms.coordinateMatch).not.toBeNull();
    expect(dms.groups[0].id).toBe('coordinates');
    expect(dms.coordinateMatch!.lat).toBeCloseTo(40.7142, 3);
    expect(dms.coordinateMatch!.lon).toBeCloseTo(-74.0058, 3);

    const swapped = buildHybridSearchResults({
      query: '74W 40N',
      remoteResults: [],
      recents: [],
    });
    expect(swapped.coordinateMatch).not.toBeNull();
    expect(swapped.coordinateMatch!.lat).toBeCloseTo(40, 4);
    expect(swapped.coordinateMatch!.lon).toBeCloseTo(-74, 4);
  });

  it('rejects out-of-range coordinates and single numbers', () => {
    const outOfRange = buildHybridSearchResults({ query: '95, 200', remoteResults: [], recents: [] });
    expect(outOfRange.coordinateMatch).toBeNull();
    expect(outOfRange.flatResults).toHaveLength(0);

    const norad = buildHybridSearchResults({ query: '25544', remoteResults: [], recents: [] });
    expect(norad.coordinateMatch).toBeNull();
    expect(norad.flatResults[0].kind).toBe('satellite');
  });
});

describe('remote/local deduplication and enrichment', () => {
  it('dedupes by id, wikiTitle, and wikidataId and enriches local hits with safe remote thumbnails', () => {
    const localTokyo = getLocationById('tokyo')!;
    expect(localTokyo.thumbnailUrl).toBeUndefined();

    const remoteTokyo = makeLoc({
      id: 'om-1850147',
      name: 'Tokyo',
      wikiTitle: 'Tokyo',
      wikidataId: 'Q1490',
      admin1: 'Tokyo',
      lat: 35.6895,
      lon: 139.6917,
      thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Tokyo.jpg/330px-Tokyo.jpg',
    });

    const { featured, global } = mergeLocalAndRemoteLocations([localTokyo], [remoteTokyo]);
    expect(global).toHaveLength(0);
    expect(featured).toHaveLength(1);
    expect(featured[0].thumbnailUrl).toBe(remoteTokyo.thumbnailUrl);
    expect(featured[0].wikidataId).toBe('Q1490');
    // Original singleton catalog entry must remain unmutated
    expect(localTokyo.thumbnailUrl).toBeUndefined();
  });

  it('dedupes within 25 km with equivalent normalized names (diacritics, City/Mount variants)', () => {
    const localNyc = getLocationById('nyc')!;
    const remoteNy = makeLoc({
      id: 'om-5128581',
      name: 'New York',
      country: 'United States',
      countryCode: 'US',
      region: 'Americas',
      lat: 40.7143,
      lon: -74.006,
    });
    expect(isDuplicateLocation(localNyc, remoteNy)).toBe(true);

    const localSao = getLocationById('sao-paulo')!;
    const remoteSao = makeLoc({
      id: 'om-3448439',
      name: 'Sao Paulo',
      country: 'Brazil',
      countryCode: 'BR',
      region: 'Americas',
      lat: -23.5475,
      lon: -46.6361,
    });
    expect(isDuplicateLocation(localSao, remoteSao)).toBe(true);

    const localEverest = getLocationById('everest')!;
    const remoteEverest = makeLoc({
      id: 'wiki-everest',
      name: 'Mount Everest',
      country: 'Nepal',
      countryCode: 'NP',
      category: 'natural',
      lat: 27.9881,
      lon: 86.925,
    });
    expect(isDuplicateLocation(localEverest, remoteEverest)).toBe(true);
  });

  it('does NOT swallow distinct nearby landmarks (e.g. Tokyo Tower near Tokyo, Eiffel Tower near Paris)', () => {
    const localTokyo = getLocationById('tokyo')!;
    const remoteTokyoTower = makeLoc({
      id: 'wiki-tokyo-tower',
      name: 'Tokyo Tower',
      wikiTitle: 'Tokyo Tower',
      category: 'landmark',
      lat: 35.6586,
      lon: 139.7454,
    });
    expect(isDuplicateLocation(localTokyo, remoteTokyoTower)).toBe(false);

    // Paris has 'Eiffel Tower' as a curated search alias — must NOT suppress remote Eiffel Tower!
    const localParis = getLocationById('paris')!;
    const remoteEiffel = makeLoc({
      id: 'wiki-eiffel',
      name: 'Eiffel Tower',
      wikiTitle: 'Eiffel Tower',
      country: 'France',
      countryCode: 'FR',
      region: 'Europe',
      category: 'landmark',
      lat: 48.8584,
      lon: 2.2945,
    });
    expect(isDuplicateLocation(localParis, remoteEiffel)).toBe(false);

    const merged = mergeLocalAndRemoteLocations([localParis], [remoteEiffel]);
    expect(merged.featured).toHaveLength(1);
    expect(merged.global).toHaveLength(1);
    expect(merged.global[0].name).toBe('Eiffel Tower');
  });

  it('keeps same-named places that are more than 25 km apart (Rome, Italy vs Rome, Georgia)', () => {
    const localRome = getLocationById('rome')!;
    const remoteRomeGa = makeLoc({
      id: 'om-rome-ga',
      name: 'Rome',
      country: 'United States',
      countryCode: 'US',
      admin1: 'Georgia',
      region: 'Americas',
      lat: 34.257,
      lon: -85.1647,
    });
    expect(isDuplicateLocation(localRome, remoteRomeGa)).toBe(false);
  });

  it('ignores unsafe thumbnail URLs when enriching local matches', () => {
    const localTokyo = getLocationById('tokyo')!;
    const hostileRemote = makeLoc({
      id: 'om-hostile',
      name: 'Tokyo',
      wikiTitle: 'Tokyo',
      lat: 35.68,
      lon: 139.65,
      thumbnailUrl: 'javascript:alert(1)',
    });
    const { featured } = mergeLocalAndRemoteLocations([localTokyo], [hostileRemote]);
    expect(featured[0].thumbnailUrl).toBeUndefined();
  });
});

describe('recents localStorage persistence', () => {
  it('adds, orders newest-first, deduplicates, and caps at 6 items', () => {
    const storage = createMemoryStorage();
    const picks = GLOBAL_LOCATIONS.slice(0, 8);

    let list: GeoLocation[] = [];
    for (const loc of picks) {
      list = addRecentSearch(loc, list, storage);
    }

    expect(list).toHaveLength(MAX_RECENT_SEARCHES);
    expect(list.map((l) => l.id)).toEqual(picks.slice(2, 8).reverse().map((l) => l.id));

    // Re-adding an existing item moves it to index 0 without duplicating
    const target = picks[4];
    list = addRecentSearch(target, list, storage);
    expect(list).toHaveLength(MAX_RECENT_SEARCHES);
    expect(list[0].id).toBe(target.id);
    expect(list.filter((l) => l.id === target.id)).toHaveLength(1);

    // Reload from storage produces the exact same ordered list
    const reloaded = loadRecentSearches(storage);
    expect(reloaded.map((l) => l.id)).toEqual(list.map((l) => l.id));
  });

  it('deduplicates remote vs curated versions of the same place in recents', () => {
    const storage = createMemoryStorage();
    const curatedTokyo = getLocationById('tokyo')!;
    const remoteTokyo = makeLoc({
      id: 'om-1850147',
      name: 'Tokyo',
      wikiTitle: 'Tokyo',
      lat: 35.6895,
      lon: 139.6917,
    });

    let list = addRecentSearch(curatedTokyo, [], storage);
    list = addRecentSearch(remoteTokyo, list, storage);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('om-1850147');
  });

  it('recovers cleanly from corrupt JSON, non-array values, invalid entries, and unsafe thumbnails', () => {
    expect(loadRecentSearches(createMemoryStorage({ [RECENT_SEARCHES_KEY]: '{not-valid-json' }))).toEqual([]);
    expect(loadRecentSearches(createMemoryStorage({ [RECENT_SEARCHES_KEY]: '"hello"' }))).toEqual([]);
    expect(loadRecentSearches(createMemoryStorage({ [RECENT_SEARCHES_KEY]: '42' }))).toEqual([]);

    const mixedPayload = JSON.stringify([
      { id: 'bad-lat', name: 'Mars', category: 'city', lat: 120, lon: 10 },
      { id: 'bad-cat', name: 'NoCat', category: 'spaceship', lat: 10, lon: 10 },
      null,
      {
        id: 'good-1',
        name: 'Kyoto',
        country: 'Japan',
        countryCode: 'jp',
        region: 'Asia',
        category: 'city',
        lat: 35.0116,
        lon: 135.7681,
        elevationM: 50,
        summary: 'Historic city',
        thumbnailUrl: 'https://evil.example.com/x.jpg',
      },
      {
        id: 'good-1', // duplicate id should be dropped
        name: 'Kyoto',
        country: 'Japan',
        region: 'Asia',
        category: 'city',
        lat: 35.0116,
        lon: 135.7681,
        elevationM: 50,
        summary: 'Duplicate',
      },
    ]);

    const loaded = loadRecentSearches(createMemoryStorage({ [RECENT_SEARCHES_KEY]: mixedPayload }));
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('good-1');
    expect(loaded[0].countryCode).toBe('JP');
    expect(loaded[0].thumbnailUrl).toBeUndefined();
    expect(readGeoLocation({ id: '', name: 'x', category: 'city', lat: 0, lon: 0 })).toBeNull();
  });

  it('never throws when storage raises SecurityError or QuotaExceededError', () => {
    const throwing = createThrowingStorage();
    expect(loadRecentSearches(throwing)).toEqual([]);

    const tokyo = getLocationById('tokyo')!;
    const updated = addRecentSearch(tokyo, [], throwing);
    expect(updated).toHaveLength(1);
    expect(updated[0].id).toBe('tokyo');

    expect(() => clearRecentSearches(throwing)).not.toThrow();
  });

  it('drops a fractional population that would round down to zero', () => {
    const place = { id: 'p-1', name: 'Hamlet', category: 'city', lat: 10, lon: 20 };
    expect(readGeoLocation({ ...place, population: 0.4 })?.population).toBeUndefined();
    expect(readGeoLocation({ ...place, population: 1499.6 })?.population).toBe(1500);
  });
});

describe('search row formatters & country helpers', () => {
  it('formats compact population numbers cleanly', () => {
    expect(formatCompactPopulation(14_000_000)).toBe('14.0M');
    expect(formatCompactPopulation(14_050_000)).toBe('14.1M');
    expect(formatCompactPopulation(125_400_000)).toBe('125M');
    expect(formatCompactPopulation(436_000)).toBe('436K');
    expect(formatCompactPopulation(12_400)).toBe('12.4K');
    expect(formatCompactPopulation(850)).toBe('850');
  });

  it('rolls a population just under one million over to 1.0M instead of 1000K', () => {
    expect(formatCompactPopulation(999_499)).toBe('999K');
    expect(formatCompactPopulation(999_500)).toBe('1.0M');
    expect(formatCompactPopulation(999_999)).toBe('1.0M');
    expect(formatPlaceBadge({ ...getLocationById('tokyo')!, population: 999_780 })).toBe('City · 1.0M');
  });

  it('formats place badges for cities, natural peaks/trenches, spaceports, and coordinates', () => {
    expect(formatPlaceBadge(getLocationById('tokyo')!)).toBe('City · 14.1M');
    expect(formatPlaceBadge(getLocationById('everest')!)).toBe('Natural · 8,849 m');
    expect(formatPlaceBadge(getLocationById('mariana-trench')!)).toBe('Natural · −10,984 m');
    expect(formatPlaceBadge(getLocationById('ksc')!)).toBe('Spaceport');

    const coord = buildHybridSearchResults({ query: '35.68, 139.65', remoteResults: [], recents: [] })
      .coordinateMatch!;
    expect(formatPlaceBadge(coord)).toBe('Coords');
    expect(resolveLocationCountryCode(coord)).toBeNull();
    expect(formatPlaceSubtitle(coord)).toContain('custom');
  });

  it('resolves country codes and builds non-redundant admin1/country subtitles', () => {
    expect(resolveLocationCountryCode(getLocationById('tokyo')!)).toBe('JP');
    expect(resolveLocationCountryCode(getLocationById('mariana-trench')!)).toBeNull();

    const inferred = makeLoc({
      id: 'x',
      name: 'Osaka',
      country: 'Japan',
      countryCode: undefined,
      admin1: 'Osaka',
      lat: 34.69,
      lon: 135.5,
    });
    expect(resolveLocationCountryCode(inferred)).toBe('JP');
    // admin1 === name should not repeat 'Osaka, Japan' -> just 'Japan'
    expect(formatPlaceSubtitle(inferred)).toBe('Japan');

    const withAdmin = makeLoc({
      id: 'y',
      name: 'Austin',
      country: 'United States',
      countryCode: 'US',
      admin1: 'Texas',
      lat: 30.27,
      lon: -97.74,
    });
    expect(formatPlaceSubtitle(withAdmin)).toBe('Texas, United States');
  });
});

describe('exact remote landmark ordering & SearchResults DOM contract', () => {
  it('ranks an exact remote landmark match (Eiffel Tower) ahead of an alias-only Featured city match (Paris)', () => {
    const remoteEiffel = makeLoc({
      id: 'wiki-eiffel',
      name: 'Eiffel Tower',
      wikiTitle: 'Eiffel Tower',
      country: 'France',
      countryCode: 'FR',
      region: 'Europe',
      category: 'landmark',
      lat: 48.8584,
      lon: 2.2945,
      summary: 'Wrought-iron lattice tower on the Champ de Mars in Paris',
      thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/85/Tour_Eiffel.jpg/330px-Tour_Eiffel.jpg',
    });

    const built = buildHybridSearchResults({
      query: 'Eiffel Tower',
      remoteResults: [remoteEiffel],
      recents: [],
    });

    expect(built.groups.map((g) => g.id)).toEqual(['global', 'featured']);
    expect(built.flatResults[0].kind === 'location' && built.flatResults[0].item.name).toBe('Eiffel Tower');
  });

  it('renders canonical option attributes, FlagCDN SVGs, no-referrer thumbs, and keeps local hits during remote load', () => {
    const remoteTokyo = makeLoc({
      id: 'om-1850147',
      name: 'Tokyo',
      wikiTitle: 'Tokyo',
      lat: 35.6895,
      lon: 139.6917,
      thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Tokyo.jpg/330px-Tokyo.jpg',
    });
    const built = buildHybridSearchResults({
      query: 'Tokyo',
      remoteResults: [remoteTokyo],
      recents: [],
    });

    const html = renderToStaticMarkup(
      createElement(SearchResults, {
        query: 'Tokyo',
        groups: built.groups,
        flatResults: built.flatResults,
        highlightIdx: 0,
        scrollTick: 0,
        isSearchingRemote: true,
        remoteFailed: false,
        onHighlight: () => {},
        onCommit: () => {},
      }),
    );

    expect(html).toContain('data-testid="search-result-item"');
    expect(html).toContain('id="search-option-0"');
    expect(html).toContain('role="option"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toMatch(/referrerpolicy="no-referrer"/i);
    expect(html).toContain('https://flagcdn.com/jp.svg');
    expect(html).toContain('330px-Tokyo.jpg');
    expect(html).toContain('Searching global places…');
    expect(html).not.toContain('data-testid="search-empty-state"');
  });

  it('renders explicit empty state with coordinate hint and offline notice when query has 0 matches', () => {
    const html = renderToStaticMarkup(
      createElement(SearchResults, {
        query: 'xyzzyplugh',
        groups: [],
        flatResults: [],
        highlightIdx: -1,
        scrollTick: 0,
        isSearchingRemote: false,
        remoteFailed: true,
        onHighlight: () => {},
        onCommit: () => {},
      }),
    );

    expect(html).toContain('data-testid="search-empty-state"');
    expect(html).toContain('xyzzyplugh');
    expect(html).toContain('35.68, 139.65');
    expect(html).toContain('offline');
    expect(html).not.toContain('role="listbox"');
  });

  it('keeps curated Mount Everest & Himalayas #1 for "Everest" above tiny remote towns like Everest, Kansas', () => {
    const everestKansas = makeLoc({
      id: 'om-4271065',
      name: 'Everest',
      country: 'United States',
      countryCode: 'US',
      admin1: 'Kansas',
      region: 'Americas',
      category: 'city',
      lat: 39.6758,
      lon: -95.4241,
      population: 280,
      summary: 'Town in Kansas, United States',
    });
    const everestNd = makeLoc({
      id: 'om-5059001',
      name: 'Everest',
      country: 'United States',
      countryCode: 'US',
      admin1: 'North Dakota',
      region: 'Americas',
      category: 'city',
      lat: 46.8669,
      lon: -97.2112,
      summary: 'Populated place in North Dakota, United States',
    });
    const wikiMountEverest = makeLoc({
      id: 'wiki-19590',
      name: 'Mount Everest',
      wikiTitle: 'Mount Everest',
      country: 'Nepal',
      countryCode: 'NP',
      region: 'Asia',
      category: 'natural',
      lat: 27.9881,
      lon: 86.925,
      thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e7/Everest.jpg/330px-Everest.jpg',
    });

    const built = buildHybridSearchResults({
      query: 'Everest',
      remoteResults: [everestKansas, everestNd, wikiMountEverest],
      recents: [],
    });

    expect(built.groups.map((g) => g.id)).toEqual(['featured', 'global']);
    const first = built.flatResults[0];
    expect(first.kind).toBe('location');
    if (first.kind === 'location') {
      expect(first.item.id).toBe('everest');
      expect(first.item.name).toBe('Mount Everest & Himalayas');
      // Deduped Mount Everest Wikipedia hit still enriches the curated row's thumbnail
      expect(first.item.thumbnailUrl).toBe(wikiMountEverest.thumbnailUrl);
    }
    expect(built.groups[1].items.map((i) => (i.kind === 'location' ? i.item.id : ''))).toEqual([
      'om-4271065',
      'om-5059001',
    ]);
  });

  it('keeps curated canonical & alias matches (Fuji, Kilimanjaro, Bombay, NYC) #1 ahead of remote towns', () => {
    const cases: { query: string; expectedId: string; remote: GeoLocation }[] = [
      {
        query: 'Fuji',
        expectedId: 'fuji',
        remote: makeLoc({ id: 'om-fuji', name: 'Fuji', country: 'Japan', countryCode: 'JP', lat: 35.1614, lon: 138.6763, population: 253_000 }),
      },
      {
        query: 'Kilimanjaro',
        expectedId: 'kilimanjaro',
        remote: makeLoc({ id: 'om-kili', name: 'Kilimanjaro', country: 'Tanzania', countryCode: 'TZ', category: 'region', lat: -3.2, lon: 37.5 }),
      },
      {
        query: 'Bombay',
        expectedId: 'mumbai',
        remote: makeLoc({ id: 'om-bombay-ny', name: 'Bombay', country: 'United States', countryCode: 'US', admin1: 'New York', lat: 44.938, lon: -74.565, population: 1200 }),
      },
      {
        query: 'NYC',
        expectedId: 'nyc',
        remote: makeLoc({ id: 'om-nyc-small', name: 'NYC', country: 'United States', countryCode: 'US', lat: 38.0, lon: -90.0, population: 500 }),
      },
    ];

    for (const { query, expectedId, remote } of cases) {
      const built = buildHybridSearchResults({ query, remoteResults: [remote], recents: [] });
      expect(built.groups[0].id).toBe('featured');
      expect(built.flatResults[0].kind === 'location' && built.flatResults[0].item.id).toBe(expectedId);
    }
  });

  it('scopes role="listbox" strictly to groups/options and keeps Clear recents & role="status" banners outside', () => {
    const tokyo = getLocationById('tokyo')!;
    const built = buildHybridSearchResults({ query: '', remoteResults: [], recents: [tokyo] });
    const html = renderToStaticMarkup(
      createElement(SearchResults, {
        query: '',
        groups: built.groups,
        flatResults: built.flatResults,
        highlightIdx: 0,
        scrollTick: 0,
        isSearchingRemote: true,
        remoteFailed: false,
        onHighlight: () => {},
        onCommit: () => {},
        onClearRecents: () => {},
      }),
    );

    const listboxStart = html.indexOf('role="listbox"');
    const recentsFooterStart = html.indexOf('class="search-recents-footer"');
    const statusStart = html.indexOf('role="status"');
    expect(listboxStart).toBeGreaterThan(-1);
    expect(recentsFooterStart).toBeGreaterThan(listboxStart);
    expect(statusStart).toBeGreaterThan(recentsFooterStart);

    // Extract the content strictly before the footer (i.e. inside the listbox) and confirm zero status/clear leaks
    const listboxSlice = html.slice(listboxStart, recentsFooterStart);
    expect(listboxSlice).not.toContain('role="status"');
    expect(listboxSlice).not.toContain('search-recents-clear');
    expect(listboxSlice).toContain('role="option" tabindex="-1"');
    expect(html).toContain('<button type="button" class="search-recents-clear"');

    // Loading skeleton with 0 results must NOT render an empty role="listbox"
    const loadingOnlyHtml = renderToStaticMarkup(
      createElement(SearchResults, {
        query: 'Kyoto',
        groups: [],
        flatResults: [],
        highlightIdx: -1,
        scrollTick: 0,
        isSearchingRemote: true,
        remoteFailed: false,
        onHighlight: () => {},
        onCommit: () => {},
      }),
    );
    expect(loadingOnlyHtml).not.toContain('role="listbox"');
    expect(loadingOnlyHtml).toContain('role="status"');
  });
});


