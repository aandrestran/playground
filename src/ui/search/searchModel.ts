import { countryCodeFromName, getCountryByCode } from '@/data/countries';
import { coordinateToLocation, foldText, parseCoordinateQuery, searchLocations } from '@/data/locations';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { formatCoordDD, haversineDistanceKm } from '@/engine/math/geo';
import { sanitizeImageUrl } from '@/services/placeDetailsService';
import type { GeoLocation, LocationCategory, SatelliteDefinition } from '@/types/terra';

export type SearchResult =
  | { kind: 'location'; item: GeoLocation }
  | { kind: 'satellite'; item: SatelliteDefinition };

export function searchResultKey(result: SearchResult): string {
  return result.kind === 'location' ? `loc:${result.item.id}` : `sat:${result.item.noradId}`;
}

export type SearchGroupId = 'coordinates' | 'recent' | 'featured' | 'global' | 'satellites';

export interface SearchGroup {
  id: SearchGroupId;
  label: string;
  items: SearchResult[];
}

export interface BuildHybridSearchInput {
  query: string;
  remoteResults: GeoLocation[];
  recents: GeoLocation[];
  localLimit?: number;
  remoteLimit?: number;
  featuredLimit?: number;
}

export interface BuiltHybridSearch {
  groups: SearchGroup[];
  flatResults: SearchResult[];
  coordinateMatch: GeoLocation | null;
  isEmptyQuery: boolean;
}

export const DEDUP_RADIUS_KM = 25;

const FEATURED_SATELLITE_IDS = new Set([25544, 20580]);

const CATEGORY_LABELS: Record<LocationCategory, string> = {
  city: 'City',
  landmark: 'Landmark',
  spaceport: 'Spaceport',
  natural: 'Natural',
  region: 'Region',
  country: 'Country',
};

/** Normalizes a place name for equivalence checks (strips parentheticals, '& ...', 'mount ', ' city'). */
function canonicalPlaceNames(loc: GeoLocation): string[] {
  const variants = new Set<string>();
  const add = (raw: string | undefined) => {
    if (!raw) return;
    const base = foldText(raw);
    if (base) variants.add(base);
    const noParens = foldText(raw.replace(/\s*\([^)]*\)/g, ' '));
    if (noParens) variants.add(noParens);
    const beforeAmp = foldText(raw.split('&')[0] ?? '');
    if (beforeAmp && beforeAmp.length >= 3) variants.add(beforeAmp);
  };

  add(loc.name);
  add(loc.wikiTitle);

  for (const v of Array.from(variants)) {
    const withoutCity = v.replace(/\s+city$/, '').trim();
    if (withoutCity.length >= 3 && withoutCity !== v) variants.add(withoutCity);
    const withoutMount = v.replace(/^(?:mount|mt)\s+/, '').trim();
    if (withoutMount.length >= 3 && withoutMount !== v) variants.add(withoutMount);
  }
  return Array.from(variants);
}

/**
 * Checks whether a remote place duplicates a local curated entry.
 * Uses id, canonical wikiTitle, wikidataId, or proximity (<= 25 km) + equivalent normalized name.
 * Deliberately does NOT match against city landmark aliases (e.g. Paris alias "Eiffel Tower")
 * so searching a landmark never suppresses the actual remote landmark row.
 */
export function isDuplicateLocation(local: GeoLocation, remote: GeoLocation): boolean {
  if (local.id === remote.id) return true;
  if (local.wikiTitle && remote.wikiTitle && foldText(local.wikiTitle) === foldText(remote.wikiTitle)) {
    return true;
  }
  if (local.wikidataId && remote.wikidataId && local.wikidataId === remote.wikidataId) {
    return true;
  }

  const distKm = haversineDistanceKm(local.lat, local.lon, remote.lat, remote.lon);
  if (distKm > DEDUP_RADIUS_KM) return false;

  const localNames = new Set(canonicalPlaceNames(local));
  const remoteNames = canonicalPlaceNames(remote);
  return remoteNames.some((name) => localNames.has(name));
}

/**
 * Merges remote hits against local curated matches:
 * - Enriches matching local hits with remote thumbnails / Wikidata ID / admin1 (non-mutating copy).
 * - Filters out duplicate remote entries (both vs local and vs earlier remote entries).
 */
export function mergeLocalAndRemoteLocations(
  localHits: GeoLocation[],
  remoteHits: GeoLocation[],
  remoteLimit = 8,
): { featured: GeoLocation[]; global: GeoLocation[] } {
  const featured = localHits.map((loc) => ({ ...loc }));
  const global: GeoLocation[] = [];

  for (const remote of remoteHits) {
    const matchIdx = featured.findIndex((loc) => isDuplicateLocation(loc, remote));
    if (matchIdx >= 0) {
      const target = featured[matchIdx];
      const safeThumb = sanitizeImageUrl(remote.thumbnailUrl, 330);
      if (!target.thumbnailUrl && safeThumb) target.thumbnailUrl = safeThumb;
      if (!target.wikidataId && remote.wikidataId) target.wikidataId = remote.wikidataId;
      if (!target.admin1 && remote.admin1) target.admin1 = remote.admin1;
      continue;
    }

    if (global.some((existing) => isDuplicateLocation(existing, remote))) {
      continue;
    }

    global.push(remote);
    if (global.length >= remoteLimit) break;
  }

  return { featured, global };
}

/** Matches tracked satellites for empty (featured ISS + Hubble) or non-empty queries. */
export function matchSatellites(query: string): { items: SatelliteDefinition[]; hasExactMatch: boolean } {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      items: TRACKED_SATELLITES.filter((s) => FEATURED_SATELLITE_IDS.has(s.noradId)),
      hasExactMatch: false,
    };
  }

  const folded = foldText(trimmed);
  const lower = trimmed.toLowerCase();
  let hasExactMatch = false;

  const matched = TRACKED_SATELLITES.filter((s) => {
    const fName = foldText(s.name);
    const fShort = foldText(s.shortName);
    const norad = String(s.noradId);
    const fAgency = foldText(s.agency);
    const fRegime = s.regime.toLowerCase();

    if (folded && (fShort === folded || fName === folded || norad === trimmed)) {
      hasExactMatch = true;
      return true;
    }
    return (
      s.name.toLowerCase().includes(lower) ||
      s.shortName.toLowerCase().includes(lower) ||
      norad.includes(trimmed) ||
      s.agency.toLowerCase().includes(lower) ||
      (folded.length >= 2 && (fName.includes(folded) || fShort.includes(folded) || fAgency.includes(folded))) ||
      (folded.length >= 3 && fRegime === folded)
    );
  });

  return { items: matched, hasExactMatch };
}

/** Builds grouped hybrid search sections and flat keyboard-navigable result array. */
export function buildHybridSearchResults({
  query,
  remoteResults,
  recents,
  localLimit = 6,
  remoteLimit = 8,
  featuredLimit = 6,
}: BuildHybridSearchInput): BuiltHybridSearch {
  const trimmed = query.trim();
  const isEmptyQuery = trimmed.length === 0;
  const groups: SearchGroup[] = [];

  if (isEmptyQuery) {
    const recentIds = new Set(recents.map((loc) => loc.id));
    if (recents.length > 0) {
      groups.push({
        id: 'recent',
        label: 'Recent',
        items: recents.map((item) => ({ kind: 'location', item })),
      });
    }

    const featuredLocs = searchLocations('', featuredLimit + recents.length)
      .filter((loc) => !recentIds.has(loc.id) && !recents.some((recent) => isDuplicateLocation(loc, recent)))
      .slice(0, featuredLimit);

    if (featuredLocs.length > 0) {
      groups.push({
        id: 'featured',
        label: 'Featured',
        items: featuredLocs.map((item) => ({ kind: 'location', item })),
      });
    }

    const featuredSats = matchSatellites('').items;
    if (featuredSats.length > 0) {
      groups.push({
        id: 'satellites',
        label: 'Satellites',
        items: featuredSats.map((item) => ({ kind: 'satellite', item })),
      });
    }

    return {
      groups,
      flatResults: groups.flatMap((g) => g.items),
      coordinateMatch: null,
      isEmptyQuery: true,
    };
  }

  // 1. Coordinate tier (0 ms, highest priority)
  const parsedCoord = parseCoordinateQuery(trimmed);
  const coordinateMatch = parsedCoord ? coordinateToLocation(parsedCoord.lat, parsedCoord.lon) : null;
  if (coordinateMatch) {
    groups.push({
      id: 'coordinates',
      label: 'Coordinates',
      items: [{ kind: 'location', item: coordinateMatch }],
    });
  }

  // 2. Local curated + remote merged/deduped tiers
  const localHits = coordinateMatch ? [] : searchLocations(trimmed, localLimit);
  const { featured, global } = mergeLocalAndRemoteLocations(
    localHits,
    coordinateMatch ? [] : remoteResults,
    remoteLimit,
  );

  // 3. Satellite matches
  const { items: matchedSats, hasExactMatch: exactSatMatch } = coordinateMatch
    ? { items: [], hasExactMatch: false }
    : matchSatellites(trimmed);

  const foldedQuery = foldText(trimmed);
  const hasCanonicalFeaturedMatch = featured.some((loc) =>
    canonicalPlaceNames(loc).some((name) => name === foldedQuery || name.startsWith(`${foldedQuery} `)),
  );
  const aliasMatchedFeatured = featured.filter((loc) =>
    (loc.aliases ?? []).some((alias) => foldText(alias) === foldedQuery),
  );
  const hasAliasFeaturedMatch = aliasMatchedFeatured.length > 0;
  const hasExactFeaturedName = hasCanonicalFeaturedMatch || hasAliasFeaturedMatch;

  const isExactGlobalMatch = (loc: GeoLocation): boolean =>
    foldText(loc.name) === foldedQuery || foldText(loc.wikiTitle ?? '') === foldedQuery;
  const isNotableGlobalPlace = (loc: GeoLocation): boolean =>
    Boolean(loc.wikiTitle) || (loc.population ?? 0) >= 50_000 || loc.category === 'country';

  // Only hoist Global Places above Featured when:
  // - No canonical featured name matches AND either:
  //   (a) no alias featured match exists and a notable remote place matches exactly, OR
  //   (b) featured only matched a city via a landmark alias (e.g. Paris alias "Eiffel Tower")
  //       and remote has a distinct non-city Wikipedia entity with that exact name.
  const hasDistinctGlobalLandmarkForCityAlias =
    !hasCanonicalFeaturedMatch &&
    hasAliasFeaturedMatch &&
    aliasMatchedFeatured.every((loc) => loc.category === 'city') &&
    global.some((loc) => isExactGlobalMatch(loc) && Boolean(loc.wikiTitle) && loc.category !== 'city');

  const hoistGlobalAheadOfFeatured =
    (!hasExactFeaturedName && global.some((loc) => isExactGlobalMatch(loc) && isNotableGlobalPlace(loc))) ||
    hasDistinctGlobalLandmarkForCityAlias;

  const pushSatellites = () => {
    if (matchedSats.length > 0) {
      groups.push({
        id: 'satellites',
        label: 'Satellites',
        items: matchedSats.map((item) => ({ kind: 'satellite', item })),
      });
    }
  };

  const pushFeatured = () => {
    if (featured.length > 0) {
      groups.push({
        id: 'featured',
        label: 'Featured',
        items: featured.map((item) => ({ kind: 'location', item })),
      });
    }
  };

  const pushGlobal = () => {
    if (global.length > 0) {
      groups.push({
        id: 'global',
        label: 'Global Places',
        items: global.map((item) => ({ kind: 'location', item })),
      });
    }
  };

  // Exact satellite query (e.g. "ISS", "Hubble", "25544") stays pinned above weak/remote matches.
  if (exactSatMatch && !hasExactFeaturedName) {
    pushSatellites();
  }

  if (hoistGlobalAheadOfFeatured) {
    pushGlobal();
    pushFeatured();
  } else {
    pushFeatured();
    pushGlobal();
  }

  if (!exactSatMatch || hasExactFeaturedName) {
    pushSatellites();
  }

  return {
    groups,
    flatResults: groups.flatMap((g) => g.items),
    coordinateMatch,
    isEmptyQuery: false,
  };
}

/** Resolves a best-effort uppercase ISO-3166-1 alpha-2 country code for a GeoLocation. */
export function resolveLocationCountryCode(loc: GeoLocation): string | null {
  if (loc.source === 'coordinates') return null;
  if (loc.countryCode && /^[A-Za-z]{2}$/.test(loc.countryCode.trim())) {
    return loc.countryCode.trim().toUpperCase();
  }
  return countryCodeFromName(loc.country);
}

/** Compact population formatting ('14.0M', '436K', '850'). */
export function formatCompactPopulation(population: number): string {
  if (!Number.isFinite(population) || population < 0) return '';
  // 999,500+ would round to '1000K'; show it as '1.0M'.
  if (population >= 999_500) {
    const millions = population / 1_000_000;
    return `${millions >= 100 ? Math.round(millions) : millions.toFixed(1)}M`;
  }
  if (population >= 1_000) {
    const thousands = population / 1_000;
    return `${thousands >= 100 ? Math.round(thousands) : Number(thousands.toFixed(1))}K`;
  }
  return Math.round(population).toLocaleString('en-US');
}

/** Compact elevation formatting with typographic minus ('8,849 m', '−10,984 m'). */
export function formatElevationMeters(elevationM: number): string {
  const rounded = Math.round(elevationM);
  const absFormatted = Math.abs(rounded).toLocaleString('en-US');
  return rounded < 0 ? `−${absFormatted} m` : `${absFormatted} m`;
}

/** Subtle category + population/elevation badge for a place row. */
export function formatPlaceBadge(loc: GeoLocation): string {
  if (loc.source === 'coordinates') return 'Coords';
  const label = CATEGORY_LABELS[loc.category] ?? 'Place';
  if (typeof loc.population === 'number' && Number.isFinite(loc.population) && loc.population > 0) {
    return `${label} · ${formatCompactPopulation(loc.population)}`;
  }
  if (
    typeof loc.elevationM === 'number' &&
    Number.isFinite(loc.elevationM) &&
    ((loc.category === 'natural' && Math.abs(loc.elevationM) >= 300) || Math.abs(loc.elevationM) >= 1500)
  ) {
    return `${label} · ${formatElevationMeters(loc.elevationM)}`;
  }
  return label;
}

/** Country / admin1 subtitle line for a place row. */
export function formatPlaceSubtitle(loc: GeoLocation): string {
  if (loc.source === 'coordinates') {
    return 'Fly to custom surface coordinates';
  }
  const cc = resolveLocationCountryCode(loc);
  const countryName = loc.country.trim() || getCountryByCode(cc)?.name || '';
  const admin1 = loc.admin1?.trim() ?? '';
  const foldedName = foldText(loc.name);
  const foldedCountry = foldText(countryName);
  const foldedAdmin = foldText(admin1);

  const parts: string[] = [];
  if (admin1 && foldedAdmin !== foldedName && foldedAdmin !== foldedCountry) {
    parts.push(admin1);
  }
  if (countryName && foldedCountry !== foldedName) {
    parts.push(countryName);
  }
  if (parts.length > 0) return parts.join(', ');

  if (loc.region && loc.region !== 'Earth' && loc.region !== 'Coordinates') {
    return loc.region;
  }
  return `${formatCoordDD(loc.lat, 'N', 'S', 2)}, ${formatCoordDD(loc.lon, 'E', 'W', 2)}`;
}
