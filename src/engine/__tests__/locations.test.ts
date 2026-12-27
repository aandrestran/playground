import { describe, expect, it } from 'vitest';
import {
  coordinateToLocation,
  findNearestLocation,
  foldText,
  getLocationById,
  GLOBAL_LOCATIONS,
  parseCoordinateQuery,
  searchLocations,
} from '@/data/locations';
import { getCountryByCode } from '@/data/countries';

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

describe('location enrichment', () => {
  it('every entry has a wikiTitle, a valid IANA timezone and curated source', () => {
    for (const loc of GLOBAL_LOCATIONS) {
      expect(loc.wikiTitle, loc.id).toBeTruthy();
      expect(loc.timezone, loc.id).toBeTruthy();
      expect(() => new Intl.DateTimeFormat('en-US', { timeZone: loc.timezone })).not.toThrow();
      expect(loc.source).toBe('curated');
      expect(loc.highlights?.length ?? 0, loc.id).toBeGreaterThanOrEqual(2);
      expect(loc.highlights?.length ?? 0, loc.id).toBeLessThanOrEqual(3);
    }
  });

  it('countryCode, when present, is an uppercase ISO code in the bundled country table', () => {
    let withCode = 0;
    for (const loc of GLOBAL_LOCATIONS) {
      if (loc.countryCode === undefined) continue;
      withCode++;
      expect(loc.countryCode, loc.id).toMatch(/^[A-Z]{2}$/);
      expect(getCountryByCode(loc.countryCode), loc.id).not.toBeNull();
    }
    expect(withCode).toBeGreaterThanOrEqual(GLOBAL_LOCATIONS.length - 2);
    expect(getLocationById('everest')?.countryCode).toBe('NP');
    expect(getLocationById('mcmurdo')?.countryCode).toBe('AQ');
    expect(getLocationById('mariana-trench')?.countryCode).toBeUndefined();
  });

  it('cities carry a positive population; non-cities do not', () => {
    for (const loc of GLOBAL_LOCATIONS) {
      if (loc.category === 'city') expect(loc.population, loc.id).toBeGreaterThan(10_000);
      else expect(loc.population, loc.id).toBeUndefined();
    }
  });

  it('never labels a non-spaceport entry with the word spaceport', () => {
    for (const loc of GLOBAL_LOCATIONS) {
      if (loc.category === 'spaceport') continue;
      const text = [loc.name, loc.summary, loc.wikiTitle, ...(loc.aliases ?? []), ...(loc.highlights ?? [])].join(' ');
      expect(text.toLowerCase(), loc.id).not.toContain('spaceport');
    }
  });

  it('keeps base identifiers and coordinates stable', () => {
    const tokyo = getLocationById('tokyo');
    expect(tokyo?.lat).toBe(35.6762);
    expect(tokyo?.lon).toBe(139.6503);
    expect(tokyo?.wikiTitle).toBe('Tokyo');
    expect(getLocationById('tromso')?.wikiTitle).toBe('Tromsø');
    expect(getLocationById('giza')?.wikiTitle).toBe('Giza pyramid complex');
    expect(getLocationById('nope')).toBeUndefined();
    expect(getLocationById('')).toBeUndefined();
  });
});

describe('foldText and diacritic/alias-aware search', () => {
  it('folds diacritics, special letters, case and punctuation', () => {
    expect(foldText('São Paulo')).toBe('sao paulo');
    expect(foldText('Tromsø')).toBe('tromso');
    expect(foldText('  Galápagos   Islands ')).toBe('galapagos islands');
    expect(foldText('Zürich')).toBe('zurich');
    expect(foldText('Amundsen–Scott')).toBe('amundsen scott');
    expect(foldText('Straße')).toBe('strasse');
    expect(foldText('')).toBe('');
  });

  it.each([
    ['Sao Paulo', 'sao-paulo'],
    ['sao paulo', 'sao-paulo'],
    ['São Paulo', 'sao-paulo'],
    ['Tromso', 'tromso'],
    ['TROMSØ', 'tromso'],
    ['Galapagos', 'galapagos'],
    ['zurich', 'zurich'],
    ['reykjavik', 'reykjavik'],
    ['bombay', 'mumbai'],
    ['peking', 'beijing'],
    ['NYC', 'nyc'],
    ['big apple', 'nyc'],
    ['Chomolungma', 'everest'],
    ['sagarmatha', 'everest'],
    ['Eye of the Sahara', 'sahara-eye'],
    ['Cape Canaveral', 'ksc'],
    ['boca chica', 'starbase'],
    ['Challenger Deep', 'mariana-trench'],
    ['Giza pyramid complex', 'giza'],
    ['mount fuji', 'fuji'],
  ])('%s → %s first', (query, id) => {
    expect(searchLocations(query)[0]?.id).toBe(id);
  });

  it('ranks name matches above summary-only matches', () => {
    const results = searchLocations('tokyo', 10);
    expect(results[0]?.id).toBe('tokyo');
    // Mount Fuji only mentions Tokyo in its summary, so it must rank below.
    const fujiIdx = results.findIndex((l) => l.id === 'fuji');
    if (fujiIdx >= 0) expect(fujiIdx).toBeGreaterThan(0);
  });

  it('supports country names and ISO codes', () => {
    const japan = searchLocations('japan', 10).map((l) => l.id);
    expect(japan).toEqual(expect.arrayContaining(['tokyo', 'fuji', 'tanegashima']));
    const jp = searchLocations('JP', 10).map((l) => l.id);
    expect(jp).toContain('tokyo');
  });

  it('AND-matches multi-word queries across fields', () => {
    expect(searchLocations('tokyo japan')[0]?.id).toBe('tokyo');
  });

  it('handles empty/whitespace/no-hit queries and limits', () => {
    expect(searchLocations('').length).toBe(8);
    expect(searchLocations('   ', 3).length).toBe(3);
    expect(searchLocations('zzqxv')).toEqual([]);
    expect(searchLocations('city', 2).length).toBeLessThanOrEqual(2);
  });
});

describe('parseCoordinateQuery', () => {
  const close = (r: { lat: number; lon: number } | null, lat: number, lon: number) => {
    expect(r).not.toBeNull();
    expect(r!.lat).toBeCloseTo(lat, 4);
    expect(r!.lon).toBeCloseTo(lon, 4);
  };

  it('parses decimal pairs', () => {
    close(parseCoordinateQuery('35.68, 139.65'), 35.68, 139.65);
    close(parseCoordinateQuery('35.68 139.65'), 35.68, 139.65);
    close(parseCoordinateQuery('-33.86,151.2'), -33.86, 151.2);
    close(parseCoordinateQuery('  -33.86 ,  -70.5 '), -33.86, -70.5);
    close(parseCoordinateQuery('0, 0'), 0, 0);
    close(parseCoordinateQuery('90, -180'), 90, -180);
  });

  it('parses hemisphere-suffixed and -prefixed decimals', () => {
    close(parseCoordinateQuery('35.68N 139.65E'), 35.68, 139.65);
    close(parseCoordinateQuery('33.86S, 151.2E'), -33.86, 151.2);
    close(parseCoordinateQuery('n 35.68 e 139.65'), 35.68, 139.65);
    close(parseCoordinateQuery('35.68° N, 139.65° E'), 35.68, 139.65);
  });

  it('lets the hemisphere decide latitude vs longitude', () => {
    close(parseCoordinateQuery('74W 40N'), 40, -74);
    close(parseCoordinateQuery('139.65E, 35.68S'), -35.68, 139.65);
  });

  it('parses degrees-minutes-seconds in ASCII and typographic notation', () => {
    close(parseCoordinateQuery("40°42'N 74°00'W"), 40.7, -74);
    close(parseCoordinateQuery('40°42′51″N 74°0′21″W'), 40 + 42 / 60 + 51 / 3600, -(74 + 21 / 3600));
    close(parseCoordinateQuery('40°42\'51"N, 74°0\'21"W'), 40 + 42 / 60 + 51 / 3600, -(74 + 21 / 3600));
    close(parseCoordinateQuery('N 40 42 51 W 74 0 21'), 40 + 42 / 60 + 51 / 3600, -(74 + 21 / 3600));
    close(parseCoordinateQuery("33°51'S 151°12'E"), -(33 + 51 / 60), 151.2);
    close(parseCoordinateQuery("40°42' 74°0'"), 40.7, 74);
  });

  it('reads a doubled prime or curly apostrophe as the seconds mark', () => {
    const lat = 40 + 42 / 60 + 51 / 3600;
    const lon = -(74 + 21 / 3600);
    close(parseCoordinateQuery("40°42'51''N 74°0'21''W"), lat, lon);
    close(parseCoordinateQuery('40°42′51′′N 74°0′21′′W'), lat, lon);
    close(parseCoordinateQuery('40°42’51’’N 74°0’21’’W'), lat, lon);
  });

  it('reads coordinates with an explicit leading plus sign', () => {
    close(parseCoordinateQuery('+40.7128, -74.0060'), 40.7128, -74.006);
    close(parseCoordinateQuery('+35.68 +139.65'), 35.68, 139.65);
    close(parseCoordinateQuery('+40°42\'51", -74°0\'21"'), 40 + 42 / 60 + 51 / 3600, -(74 + 21 / 3600));
    close(parseCoordinateQuery('+0, -0'), 0, 0);
  });

  it.each([
    [''],
    ['   '],
    ['tokyo'],
    ['Mount Everest'],
    ['35.68'],
    ['42'],
    ['91, 0'],
    ['-90.5, 10'],
    ['10, 181'],
    ['0, -180.01'],
    ["40°60'N 74°0'W"],
    ['40°42′60″N 74°0′21″W'],
    ['N 40 75 0 W 74 0 0'],
    ['35.68N 139.65N'],
    ['35.68E 139.65W'],
    ['-35.68S 139.65E'],
    ['+35.68N 139.65E'],
    ["40°+42' 74°0'"],
    ['12+3, 4'],
    ['1.2.3, 4'],
    ['35.68, 139.65, 10'],
    ['35.68 139.65 10'],
    ['N40 abc'],
    ['40.5°30\'N 74°W'],
  ])('rejects %j', (input) => {
    expect(parseCoordinateQuery(input)).toBeNull();
  });
});

describe('coordinateToLocation', () => {
  it('builds a synthetic GeoLocation with stable id and formatted name', () => {
    const loc = coordinateToLocation(35.68, 139.65);
    expect(loc).toMatchObject({
      id: 'coord-35.6800_139.6500',
      name: '35.6800° N, 139.6500° E',
      category: 'region',
      elevationM: null,
      source: 'coordinates',
      country: '',
      region: 'Coordinates',
      summary: 'Custom coordinate',
      lat: 35.68,
      lon: 139.65,
    });
  });

  it('formats southern/western hemispheres and normalizes negative zero', () => {
    const loc = coordinateToLocation(-33.86, -70.5);
    expect(loc.id).toBe('coord--33.8600_-70.5000');
    expect(loc.name).toBe('33.8600° S, 70.5000° W');
    expect(coordinateToLocation(-0.00001, -0).id).toBe('coord-0.0000_0.0000');
  });

  it('round-trips through getLocationById', () => {
    const loc = coordinateToLocation(-33.86, 151.2);
    expect(getLocationById(loc.id)).toEqual(loc);
  });
});
