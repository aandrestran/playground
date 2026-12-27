import { getCountryByCode } from '@/data/countries';
import { getDateTimeFormatter } from '@/engine/dateTimeFormatCache';
import { degreesToCompass, formatCoordDD } from '@/engine/math/geo';
import { sanitizeImageUrl, sanitizeWikipediaUrl } from '@/services/placeDetailsService';
import type {
  GeoLocation,
  NearbyPlace,
  PlaceDetails,
  PlacePhoto,
  SolarRiseSetInfo,
} from '@/types/terra';

export type HeroFallbackTheme = 'daylight' | 'golden' | 'twilight' | 'night';

export interface HeroCandidate {
  url: string;
  photoIndex: number;
  tier: 1 | 2;
}

export interface FormattedLocalTime {
  timeText: string;
  dateText: string;
  zoneLabel: string;
  isEstimated: boolean;
}

/** Strictly validates an external https:// official website URL (Wikidata P856). */
export function sanitizeOfficialWebsite(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (!parsed.hostname.includes('.')) return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/** Strictly validates Wikimedia Commons or English Wikipedia attribution links. */
export function sanitizeCommonsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (parsed.hostname !== 'commons.wikimedia.org' && parsed.hostname !== 'en.wikipedia.org') {
      return undefined;
    }
    if (!parsed.pathname.startsWith('/wiki/')) return undefined;
    if (parsed.username || parsed.password || parsed.port) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export { sanitizeImageUrl, sanitizeWikipediaUrl };

/**
 * Builds a deduplicated, sanitized list of up to 6 photos for gallery + lightbox,
 * ensuring a valid heroImageUrl (or fallback thumbnail) is always addressable.
 */
export function buildPlacePhotos(
  details: PlaceDetails | null,
  fallbackThumbUrl?: string,
  failedUrls?: ReadonlySet<string>,
): PlacePhoto[] {
  const photos: PlacePhoto[] = [];
  const seen = new Set<string>();

  const pushPhoto = (candidate: PlacePhoto) => {
    if (photos.length >= 6) return;
    if (failedUrls?.has(candidate.fullUrl) && failedUrls.has(candidate.thumbUrl)) return;
    const key = candidate.fullUrl || candidate.thumbUrl;
    if (!key || seen.has(key)) return;
    seen.add(key);
    photos.push(candidate);
  };

  const heroUrl = sanitizeImageUrl(details?.heroImageUrl);
  const summaryThumbUrl = sanitizeImageUrl(details?.thumbnailUrl);

  const rawPhotos = details?.photos ?? [];
  const sanitizedGallery: PlacePhoto[] = [];
  for (const raw of rawPhotos) {
    const thumbUrl = sanitizeImageUrl(raw.thumbUrl);
    const fullUrl = sanitizeImageUrl(raw.fullUrl) ?? thumbUrl;
    if (!thumbUrl || !fullUrl) continue;
    const commonsUrl = sanitizeCommonsUrl(raw.commonsUrl);
    sanitizedGallery.push({
      thumbUrl,
      fullUrl,
      caption: raw.caption,
      title: raw.title,
      commonsUrl,
    });
  }

  // If heroImageUrl isn't already represented in gallery photos, place it first so index 0 matches the hero.
  if (heroUrl) {
    const alreadyInGallery = sanitizedGallery.some(
      (p) => p.fullUrl === heroUrl || p.thumbUrl === heroUrl,
    );
    if (!alreadyInGallery) {
      pushPhoto({
        thumbUrl: summaryThumbUrl ?? heroUrl,
        fullUrl: heroUrl,
        caption: details?.title,
      });
    }
  }

  for (const p of sanitizedGallery) {
    pushPhoto(p);
  }

  if (photos.length === 0) {
    // Keep the actual fallback in the gallery so clicking it opens the same image.
    const fallbackUrl = [summaryThumbUrl, sanitizeImageUrl(fallbackThumbUrl)].find(
      (url) => url && !failedUrls?.has(url),
    );
    if (fallbackUrl) {
      pushPhoto({
        thumbUrl: fallbackUrl,
        fullUrl: fallbackUrl,
        caption: details?.title,
      });
    }
  }

  return photos;
}

/**
 * Ordered 3-tier hero image fallback candidates:
 *  - Tier 1: primary details.heroImageUrl
 *  - Tier 2: each photo in details.photos (fullUrl, then thumbUrl) + thumbnail fallbacks
 *  - Tier 3 (when all candidates fail / empty): caller renders deterministic orbital gradient fallback.
 */
export function buildHeroCandidates(
  details: PlaceDetails | null,
  photos: readonly PlacePhoto[],
  fallbackThumbUrl?: string,
): HeroCandidate[] {
  const candidates: HeroCandidate[] = [];
  const seen = new Set<string>();

  const push = (rawUrl: unknown, photoIndex: number, tier: 1 | 2) => {
    const url = sanitizeImageUrl(rawUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    candidates.push({ url, photoIndex, tier });
  };

  const heroUrl = sanitizeImageUrl(details?.heroImageUrl);
  if (heroUrl) {
    const matchedIdx = photos.findIndex((p) => p.fullUrl === heroUrl || p.thumbUrl === heroUrl);
    push(heroUrl, matchedIdx >= 0 ? matchedIdx : 0, 1);
  }

  photos.forEach((photo, idx) => {
    push(photo.fullUrl, idx, candidates.length === 0 ? 1 : 2);
    push(photo.thumbUrl, idx, 2);
  });

  push(details?.thumbnailUrl, 0, 2);
  push(fallbackThumbUrl, 0, 2);

  return candidates;
}

/** Returns the first non-failed hero candidate, or null to activate Tier 3 fallback banner. */
export function selectActiveHeroCandidate(
  candidates: readonly HeroCandidate[],
  failedUrls: ReadonlySet<string>,
): HeroCandidate | null {
  for (const candidate of candidates) {
    if (!failedUrls.has(candidate.url)) return candidate;
  }
  return null;
}

export interface VisibleGalleryThumb {
  photo: PlacePhoto;
  index: number;
}

/** Filters up to 6 gallery thumbnails by failed thumbUrl (never by numeric index). */
export function filterVisibleGalleryThumbs(
  photos: readonly PlacePhoto[],
  failedThumbUrls: ReadonlySet<string>,
): VisibleGalleryThumb[] {
  return photos
    .slice(0, 6)
    .map((photo, index) => ({ photo, index }))
    .filter(({ photo }) => !failedThumbUrls.has(photo.thumbUrl));
}

/** Deterministic solar-elevation tint theme for the Tier 3 orbital gradient banner. */
export function getHeroFallbackTheme(solarAltitudeDeg: number): HeroFallbackTheme {
  if (!Number.isFinite(solarAltitudeDeg)) return 'daylight';
  if (solarAltitudeDeg >= 6) return 'daylight';
  if (solarAltitudeDeg >= -0.833) return 'golden';
  if (solarAltitudeDeg >= -12) return 'twilight';
  return 'night';
}

/** Compact human-readable count ('124.0M', '8.26M', '455K', '3,200'). */
export function formatCompactNumber(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  // Thresholds sit where the smaller unit would round up to 1000 ("1000K", "1000M").
  if (value >= 999_500_000) {
    return `${(value / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')}B`;
  }
  if (value >= 999_500) {
    const decimals = value >= 100_000_000 ? 0 : value >= 10_000_000 ? 1 : 2;
    return `${(value / 1_000_000).toFixed(decimals).replace(/\.0+$/, '')}M`;
  }
  if (value >= 10_000) {
    const decimals = value >= 100_000 ? 0 : 1;
    return `${(value / 1_000).toFixed(decimals).replace(/\.0+$/, '')}K`;
  }
  return Math.round(value).toLocaleString('en-US');
}

export function formatAreaKm2(areaKm2: number | null | undefined): string | null {
  if (typeof areaKm2 !== 'number' || !Number.isFinite(areaKm2) || areaKm2 <= 0) return null;
  if (areaKm2 >= 100) return `${Math.round(areaKm2).toLocaleString('en-US')} km²`;
  if (areaKm2 >= 10) return `${areaKm2.toFixed(1)} km²`;
  return `${areaKm2.toFixed(2)} km²`;
}

export function formatElevationM(elevationM: number | null | undefined): string {
  if (typeof elevationM !== 'number' || !Number.isFinite(elevationM)) return '—';
  const rounded = Math.round(elevationM);
  if (rounded === 0) return '0 m';
  return `${rounded > 0 ? '+' : '-'}${Math.abs(rounded).toLocaleString('en-US')} m`;
}

export function formatHeightM(heightM: number | null | undefined): string | null {
  if (typeof heightM !== 'number' || !Number.isFinite(heightM) || heightM <= 0) return null;
  return Number.isInteger(heightM)
    ? `${heightM.toLocaleString('en-US')} m`
    : `${heightM.toFixed(1)} m`;
}

export function formatDistanceKm(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return '—';
  if (distanceKm < 0.1) return '<0.1 km';
  if (distanceKm < 10) return `${distanceKm.toFixed(1)} km`;
  return `${Math.round(distanceKm).toLocaleString('en-US')} km`;
}

export function formatDaylightDuration(
  daylightMinutes: number | null,
  polarState: SolarRiseSetInfo['polarState'],
): string {
  if (polarState === 'polar-day') return 'Polar Day · 24h';
  if (polarState === 'polar-night') return 'Polar Night · 0h';
  if (daylightMinutes === null || !Number.isFinite(daylightMinutes)) return '—';
  const clamped = Math.max(0, Math.min(1440, Math.round(daylightMinutes)));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function formatUtcOffsetLabel(offsetSeconds: number): string {
  if (!Number.isFinite(offsetSeconds)) return 'UTC';
  const totalMinutes = Math.round(offsetSeconds / 60);
  if (totalMinutes === 0) return 'UTC';
  const sign = totalMinutes > 0 ? '+' : '-';
  const absMins = Math.abs(totalMinutes);
  const hours = Math.floor(absMins / 60);
  const mins = absMins % 60;
  return mins === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(mins).padStart(2, '0')}`;
}

/**
 * Formats live local wall-clock time via Intl.DateTimeFormat for a known IANA timezone,
 * falling back cleanly to local solar time + estimated UTC offset when no IANA zone is available.
 */
export function formatLocalWallClock(
  dateMs: number,
  timeZone: string | null | undefined,
  lon: number,
  localSolarTime: string,
  utcOffsetSeconds?: number | null,
): FormattedLocalTime {
  const safeMs = Number.isFinite(dateMs) ? dateMs : Date.now();
  const date = new Date(safeMs);

  if (timeZone && timeZone.trim()) {
    const tz = timeZone.trim();
    const timeFmt = getDateTimeFormatter('timeH23', tz);
    const dateFmt = timeFmt ? getDateTimeFormatter('weekdayMonthDay', tz) : null;
    const zoneFmt = dateFmt ? getDateTimeFormatter('zoneShort', tz) : null;
    if (timeFmt && dateFmt && zoneFmt) {
      const timeText = timeFmt.format(date);
      const dateText = dateFmt.format(date);
      const zoneParts = zoneFmt.formatToParts(date);
      const zoneLabel =
        zoneParts.find((part) => part.type === 'timeZoneName')?.value ?? tz;
      return { timeText, dateText, zoneLabel, isEstimated: false };
    }
  }

  const estOffsetSec =
    typeof utcOffsetSeconds === 'number' && Number.isFinite(utcOffsetSeconds)
      ? utcOffsetSeconds
      : Math.round((Number.isFinite(lon) ? lon : 0) / 15) * 3600;
  const shiftedDate = new Date(safeMs + estOffsetSec * 1000);
  const utcDateFmt = getDateTimeFormatter('weekdayMonthDay', 'UTC');
  const dateText = utcDateFmt ? utcDateFmt.format(shiftedDate) : '';

  return {
    timeText: localSolarTime || '—',
    dateText,
    zoneLabel: `Est. ${formatUtcOffsetLabel(estOffsetSec)}`,
    isEstimated: true,
  };
}

/** Formats a timestamp as local YYYY-MM-DD in the place's IANA timezone (or estimated UTC offset). */
export function formatLocalIsoDate(
  dateMs: number,
  timeZone: string | null | undefined,
  lon: number,
  utcOffsetSeconds?: number | null,
): string {
  const safeMs = Number.isFinite(dateMs) ? dateMs : Date.now();
  if (timeZone && timeZone.trim()) {
    const tzFmt = getDateTimeFormatter('isoDate', timeZone.trim());
    if (tzFmt) return tzFmt.format(new Date(safeMs));
  }
  const estOffsetSec =
    typeof utcOffsetSeconds === 'number' && Number.isFinite(utcOffsetSeconds)
      ? utcOffsetSeconds
      : Math.round((Number.isFinite(lon) ? lon : 0) / 15) * 3600;
  const shiftedDate = new Date(safeMs + estOffsetSec * 1000);
  const utcFmt = getDateTimeFormatter('isoDate', 'UTC');
  return utcFmt ? utcFmt.format(shiftedDate) : shiftedDate.toISOString().slice(0, 10);
}

/** Formats an ephemeris UTC timestamp in the place's IANA timezone (or UTC if unknown). */
export function formatInstantInZone(
  utcMs: number | null,
  timeZone: string | null | undefined,
): string {
  if (utcMs === null || !Number.isFinite(utcMs)) return '—';
  const date = new Date(utcMs);

  if (timeZone && timeZone.trim()) {
    const tzFmt = getDateTimeFormatter('timeH23', timeZone.trim());
    if (tzFmt) return tzFmt.format(date);
  }

  const utcFmt = getDateTimeFormatter('timeH23', 'UTC');
  const utcStr = utcFmt ? utcFmt.format(date) : '—';
  return `${utcStr} UTC`;
}

export function formatAntipodeCoords(
  antipode: { lat: number; lon: number } | null,
): string {
  if (!antipode) return '—';
  return `${formatCoordDD(antipode.lat, 'N', 'S', 2)}, ${formatCoordDD(antipode.lon, 'E', 'W', 2)}`;
}

export function convertTempC(tempC: number, unit: 'C' | 'F'): number {
  return unit === 'C' ? tempC : (tempC * 9) / 5 + 32;
}

/** Stands in for a measurement the provider did not send. */
export const MISSING_VALUE = '—';

export function formatTemp(tempC: number | null, unit: 'C' | 'F', decimals = 1): string {
  if (tempC === null) return MISSING_VALUE;
  const val = convertTempC(tempC, unit);
  const rounded = decimals === 0 ? String(Math.round(val)) : val.toFixed(decimals);
  // A value that rounds to zero from below would otherwise read "-0.0".
  return `${Number(rounded) === 0 ? rounded.replace('-', '') : rounded}°${unit}`;
}

export function formatWind(speedKmh: number, directionDeg: number | null, unit: 'C' | 'F'): string {
  const speed = unit === 'C' ? `${Math.round(speedKmh)} km/h` : `${Math.round(speedKmh * 0.621371)} mph`;
  return directionDeg === null ? speed : `${speed} ${degreesToCompass(directionDeg)}`;
}

export function formatPercent(pct: number | null): string {
  return pct === null ? MISSING_VALUE : `${Math.round(pct)}%`;
}

/** A depth below the surface, or "—" when the feed left it out. */
export function formatDepthKm(depthKm: number | null, digits: number): string {
  return depthKm === null ? MISSING_VALUE : `${depthKm.toFixed(digits)} km`;
}

export function formatPressure(hpa: number | null): string {
  return `${hpa === null ? MISSING_VALUE : Math.round(hpa)} hPa`;
}

/** Only call a forecast "Today" when it matches the original local forecast date. */
export function formatForecastDayLabel(
  dateIso: string,
  todayLocal?: string | null,
  includeMonthDay = false,
): string {
  if (!includeMonthDay && todayLocal && dateIso === todayLocal) return 'Today';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!match) return dateIso;
  const utcMidday = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0);
  const fmt = getDateTimeFormatter(includeMonthDay ? 'monthDay' : 'weekdayShort', 'UTC');
  return fmt ? fmt.format(new Date(utcMidday)) : dateIso;
}

/** Extracts 'HH:MM' from Open-Meteo location-local ISO ('2026-12-14T06:41'). */
export function formatLocalIsoTime(localIso: string | null | undefined): string | null {
  if (!localIso || typeof localIso !== 'string') return null;
  const match = /T(\d{2}:\d{2})/.exec(localIso);
  return match ? match[1] : null;
}

export function shouldClampSummary(text: string | null | undefined): boolean {
  return typeof text === 'string' && text.trim().length > 180;
}

/** Converts a clickable NearbyPlace into a GeoLocation ready for EarthEngine.focusLocation(). */
export function nearbyPlaceToGeoLocation(
  nearby: NearbyPlace,
  context?: {
    parentCountry?: string;
    parentCountryCode?: string;
    parentRegion?: string;
    parentName?: string;
  },
): GeoLocation {
  const cc = nearby.countryCode ?? context?.parentCountryCode;
  const profile = getCountryByCode(cc);
  const slug = nearby.wikiTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  return {
    id: `nearby-${slug || 'place'}-${nearby.lat.toFixed(4)}_${nearby.lon.toFixed(4)}`,
    name: nearby.title,
    country: profile?.name ?? context?.parentCountry ?? '',
    countryCode: profile?.code ?? cc,
    region: profile?.region ?? context?.parentRegion ?? 'Earth',
    category: 'landmark',
    lat: nearby.lat,
    lon: nearby.lon,
    elevationM: null,
    summary:
      nearby.description ??
      (context?.parentName
        ? `Notable landmark near ${context.parentName}.`
        : 'Notable nearby landmark.'),
    cameraDistance: 1.52,
    wikiTitle: nearby.wikiTitle,
    thumbnailUrl: sanitizeImageUrl(nearby.thumbnailUrl),
    source: 'remote',
  };
}
