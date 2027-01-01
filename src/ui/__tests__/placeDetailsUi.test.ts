import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getLocationById } from '@/data/locations';
import { getAntipode } from '@/engine/AstronomySystem';
import { buildFallbackPassSources } from '@/engine/satellitePasses';
import type { GeoLocation, NearbyPlace, PlaceDetails, SurfaceInspection, SurfaceWeather } from '@/types/terra';
import { ISS_RECORD, passSource } from '@/engine/__tests__/orbitFixtures';
import { PlaceDetailsPanel } from '@/ui/place/PlaceDetailsPanel';
import {
  buildHeroCandidates,
  buildPlacePhotos,
  convertTempC,
  filterVisibleGalleryThumbs,
  formatAntipodeCoords,
  formatAreaKm2,
  formatCompactNumber,
  formatDaylightDuration,
  formatDistanceKm,
  formatElevationM,
  formatForecastDayLabel,
  formatHeightM,
  formatInstantInZone,
  formatLocalIsoTime,
  formatLocalWallClock,
  formatPercent,
  formatPressure,
  formatTemp,
  formatUtcOffsetLabel,
  formatWind,
  getHeroFallbackTheme,
  nearbyPlaceToGeoLocation,
  sanitizeCommonsUrl,
  sanitizeOfficialWebsite,
  selectActiveHeroCandidate,
  shouldClampSummary,
} from '@/ui/place/placeFormatters';
import {
  buildPlaceDetailsRequest,
  getPlaceSelectionKey,
} from '@/ui/place/usePlaceDetails';

const SAMPLE_HERO =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Tokyo_Skyline.jpg/1280px-Tokyo_Skyline.jpg';
const SAMPLE_THUMB_1 =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Tokyo_Skyline.jpg/500px-Tokyo_Skyline.jpg';
const SAMPLE_FULL_2 =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/b/b2/Shibuya.jpg/1280px-Shibuya.jpg';
const SAMPLE_THUMB_2 =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/b/b2/Shibuya.jpg/500px-Shibuya.jpg';

const SAMPLE_TOKYO: GeoLocation = {
  id: 'tokyo',
  name: 'Tokyo',
  country: 'Japan',
  countryCode: 'JP',
  region: 'Asia',
  category: 'city',
  lat: 35.6762,
  lon: 139.6503,
  elevationM: 40,
  summary: 'Kanto Plain megacity beside Tokyo Bay and Mount Fuji.',
  wikiTitle: 'Tokyo',
  timezone: 'Asia/Tokyo',
  population: 14_000_000,
};

const SAMPLE_WEATHER: SurfaceWeather = {
  lat: 35.6762,
  lon: 139.6503,
  temperatureC: 6.4,
  apparentTempC: 4.1,
  humidityPct: 48,
  weatherCode: 1,
  cloudCoverPct: 22,
  pressureHpa: 1018,
  windSpeedKmh: 14,
  windDirectionDeg: 320,
  observedTimeUtc: '2026-12-27T12:00:00Z',
  timezone: 'Asia/Tokyo',
  timezoneAbbreviation: 'JST',
  utcOffsetSeconds: 32400,
  isDay: true,
  forecastDateLocal: '2026-12-27',
  dailyHighC: 8,
  dailyLowC: 2,
  sunriseLocal: '2026-12-27T08:43',
  sunsetLocal: '2026-12-27T16:59',
  dailyForecast: [
    { date: '2026-12-27', weatherCode: 1, tempMaxC: 8, tempMinC: 2, precipProbMax: 10, uvIndexMax: 3 },
    { date: '2026-12-28', weatherCode: 2, tempMaxC: 9, tempMinC: 3, precipProbMax: 20, uvIndexMax: 3 },
    { date: '2026-12-29', weatherCode: 3, tempMaxC: 7, tempMinC: 1, precipProbMax: 0, uvIndexMax: 2 },
  ],
};

function makeInspection(overrides: Partial<SurfaceInspection> = {}): SurfaceInspection {
  return {
    lat: 35.6762,
    lon: 139.6503,
    latDMS: `35°40'34" N`,
    lonDMS: `139°39'01" E`,
    elevationM: 40,
    isOcean: false,
    solarAltitudeDeg: 28.5,
    solarAzimuthDeg: 170,
    localSolarTime: '11:45 LST',
    daylightPhase: 'Daylight',
    nearestLocation: { location: SAMPLE_TOKYO, distanceKm: 0 },
    matchedLocation: SAMPLE_TOKYO,
    keepClearOfCard: true,
    auroraProbPct: null,
    ...overrides,
  };
}

describe('number, area, elevation, distance & duration formatters', () => {
  it('formats compact populations across magnitudes and rejects invalid inputs', () => {
    expect(formatCompactNumber(1_408_975_000)).toBe('1.41B');
    expect(formatCompactNumber(124_000_000)).toBe('124M');
    expect(formatCompactNumber(14_200_000)).toBe('14.2M');
    expect(formatCompactNumber(8_260_000)).toBe('8.26M');
    expect(formatCompactNumber(455_000)).toBe('455K');
    expect(formatCompactNumber(12_400)).toBe('12.4K');
    expect(formatCompactNumber(3_210)).toBe('3,210');
    expect(formatCompactNumber(0)).toBe('0');
    expect(formatCompactNumber(-5)).toBeNull();
    expect(formatCompactNumber(Number.NaN)).toBeNull();
    expect(formatCompactNumber(undefined)).toBeNull();
  });

  it('rolls a compact population over to the next unit instead of showing 1000K or 1000M', () => {
    expect(formatCompactNumber(999_499)).toBe('999K');
    expect(formatCompactNumber(999_500)).toBe('1M');
    expect(formatCompactNumber(999_960)).toBe('1M');
    expect(formatCompactNumber(999_499_999)).toBe('999M');
    expect(formatCompactNumber(999_700_000)).toBe('1B');
  });

  it('formats areas, elevations, heights and distances cleanly', () => {
    expect(formatAreaKm2(377_930)).toBe('377,930 km²');
    expect(formatAreaKm2(42.5)).toBe('42.5 km²');
    expect(formatAreaKm2(2.345)).toBe('2.35 km²');
    expect(formatAreaKm2(0)).toBeNull();

    expect(formatElevationM(8849)).toBe('+8,849 m');
    expect(formatElevationM(0)).toBe('0 m');
    expect(formatElevationM(-10984)).toBe('-10,984 m');
    expect(formatElevationM(null)).toBe('—');

    expect(formatHeightM(330)).toBe('330 m');
    expect(formatHeightM(828.5)).toBe('828.5 m');
    expect(formatHeightM(0)).toBeNull();

    expect(formatDistanceKm(0.04)).toBe('<0.1 km');
    expect(formatDistanceKm(2.36)).toBe('2.4 km');
    expect(formatDistanceKm(18.7)).toBe('19 km');
    expect(formatDistanceKm(-1)).toBe('—');
  });

  it('formats daylight duration and polar states verbatim', () => {
    expect(formatDaylightDuration(588, 'normal')).toBe('9h 48m');
    expect(formatDaylightDuration(65, 'normal')).toBe('1h 05m');
    expect(formatDaylightDuration(1440, 'polar-day')).toBe('Polar Day · 24h');
    expect(formatDaylightDuration(0, 'polar-night')).toBe('Polar Night · 0h');
    expect(formatDaylightDuration(null, 'normal')).toBe('—');
  });

  it('formats antipode coordinates from AstronomySystem.getAntipode', () => {
    const anti = getAntipode(35.68, 139.65);
    expect(formatAntipodeCoords(anti)).toBe('35.68° S, 40.35° W');
    expect(formatAntipodeCoords(null)).toBe('—');
  });
});

describe('local wall-clock time & ephemeris time formatters', () => {
  it('formats live wall-clock time in IANA timezones with h23 (00:xx at midnight, never 24:xx)', () => {
    // 2026-12-15T15:05:00Z = 2026-12-16 00:05 in Asia/Tokyo (UTC+9)
    const utcMs = Date.UTC(2026, 11, 15, 15, 5, 0);
    const formatted = formatLocalWallClock(utcMs, 'Asia/Tokyo', 139.65, '00:20 LST');
    expect(formatted.isEstimated).toBe(false);
    expect(formatted.timeText).toBe('00:05');
    expect(formatted.dateText).toContain('Dec 16');
    expect(formatted.zoneLabel.length).toBeGreaterThan(0);
  });

  it('falls back gracefully to solar local time + estimated UTC offset when timezone is missing or invalid', () => {
    const utcMs = Date.UTC(2026, 11, 15, 12, 0, 0);
    const missing = formatLocalWallClock(utcMs, null, -74.0, '07:04 LST');
    expect(missing.isEstimated).toBe(true);
    expect(missing.timeText).toBe('07:04 LST');
    expect(missing.zoneLabel).toBe('Est. UTC-5');

    const invalid = formatLocalWallClock(utcMs, 'Mars/Olympus_Mons', 139.65, '21:15 LST', 19800);
    expect(invalid.isEstimated).toBe(true);
    expect(invalid.zoneLabel).toBe('Est. UTC+5:30');
  });

  it('formats UTC offset labels including zero and half-hour offsets', () => {
    expect(formatUtcOffsetLabel(0)).toBe('UTC');
    expect(formatUtcOffsetLabel(32400)).toBe('UTC+9');
    expect(formatUtcOffsetLabel(-18000)).toBe('UTC-5');
    expect(formatUtcOffsetLabel(19800)).toBe('UTC+5:30');
  });

  it('formats solar instants in place timezone or falls back to UTC', () => {
    const sunriseMs = Date.UTC(2026, 11, 14, 21, 41, 0); // 06:41 JST
    expect(formatInstantInZone(sunriseMs, 'Asia/Tokyo')).toBe('06:41');
    expect(formatInstantInZone(sunriseMs, null)).toBe('21:41 UTC');
    expect(formatInstantInZone(sunriseMs, 'Invalid/Zone')).toBe('21:41 UTC');
    expect(formatInstantInZone(null, 'Asia/Tokyo')).toBe('—');
  });

  it('reuses cached Intl.DateTimeFormat instances across repeated ticks for the same timezone', () => {
    const OrigDateTimeFormat = Intl.DateTimeFormat;
    let calls = 0;
    const SpyDateTimeFormat = new Proxy(OrigDateTimeFormat, {
      construct(target, args) {
        calls++;
        return Reflect.construct(target, args, OrigDateTimeFormat);
      },
    });
    Object.defineProperty(Intl, 'DateTimeFormat', {
      value: SpyDateTimeFormat,
      writable: true,
      configurable: true,
    });

    try {
      const baseMs = Date.UTC(2026, 11, 15, 15, 5, 0);
      formatLocalWallClock(baseMs, 'Pacific/Auckland', 174.76, '04:05 LST');
      formatInstantInZone(baseMs, 'Pacific/Auckland');
      formatForecastDayLabel('2026-12-16', '2026-12-15');
      const afterWarmup = calls;
      expect(afterWarmup).toBeGreaterThan(0);

      for (let i = 1; i <= 5; i++) {
        formatLocalWallClock(baseMs + i * 1_000, 'Pacific/Auckland', 174.76, '04:05 LST');
        formatInstantInZone(baseMs + i * 1_000, 'Pacific/Auckland');
        formatForecastDayLabel('2026-12-17', '2026-12-15');
      }
      expect(calls).toBe(afterWarmup);

      const beforeInvalid = calls;
      for (let i = 0; i < 5; i++) {
        const res = formatLocalWallClock(baseMs, 'Invalid/NeverCachedPlaceZone', 139.65, '00:20 LST');
        expect(res.isEstimated).toBe(true);
      }
      expect(calls - beforeInvalid).toBeLessThanOrEqual(2);
    } finally {
      Object.defineProperty(Intl, 'DateTimeFormat', {
        value: OrigDateTimeFormat,
        writable: true,
        configurable: true,
      });
    }
  });
});

describe('3-tier resilient hero image selection & orbital fallback themes', () => {
  it('selects Tier 1 primary hero, falls back to Tier 2 gallery photos on error, and returns null for Tier 3', () => {
    const details: PlaceDetails = {
      title: 'Tokyo',
      heroImageUrl: SAMPLE_HERO,
      photos: [
        { thumbUrl: SAMPLE_THUMB_1, fullUrl: SAMPLE_HERO, caption: 'Skyline' },
        { thumbUrl: SAMPLE_THUMB_2, fullUrl: SAMPLE_FULL_2, caption: 'Shibuya' },
      ],
      nearby: [],
      source: 'wikipedia',
    };

    const photos = buildPlacePhotos(details);
    expect(photos).toHaveLength(2);

    const candidates = buildHeroCandidates(details, photos);
    expect(candidates.map((c) => c.url)).toEqual([
      SAMPLE_HERO,
      SAMPLE_THUMB_1,
      SAMPLE_FULL_2,
      SAMPLE_THUMB_2,
    ]);

    // Tier 1: primary hero
    const tier1 = selectActiveHeroCandidate(candidates, new Set());
    expect(tier1?.url).toBe(SAMPLE_HERO);
    expect(tier1?.tier).toBe(1);
    expect(tier1?.photoIndex).toBe(0);

    // Tier 2: primary hero + thumb failed -> falls back automatically to second gallery photo
    const tier2 = selectActiveHeroCandidate(
      candidates,
      new Set([SAMPLE_HERO, SAMPLE_THUMB_1]),
    );
    expect(tier2?.url).toBe(SAMPLE_FULL_2);
    expect(tier2?.tier).toBe(2);
    expect(tier2?.photoIndex).toBe(1);

    // Tier 3: all candidates failed -> null activates deterministic orbital gradient banner
    const tier3 = selectActiveHeroCandidate(
      candidates,
      new Set([SAMPLE_HERO, SAMPLE_THUMB_1, SAMPLE_FULL_2, SAMPLE_THUMB_2]),
    );
    expect(tier3).toBeNull();
  });

  it('keeps the visible fallback addressable in the lightbox after gallery failures', () => {
    const details: PlaceDetails = {
      title: 'Tokyo',
      heroImageUrl: SAMPLE_HERO,
      thumbnailUrl: SAMPLE_THUMB_2,
      photos: [{ thumbUrl: SAMPLE_THUMB_1, fullUrl: SAMPLE_HERO }],
      nearby: [],
      source: 'wikipedia',
    };
    const failed = new Set([SAMPLE_HERO]);
    expect(buildPlacePhotos(details, SAMPLE_FULL_2, failed)).toEqual(details.photos);
    failed.add(SAMPLE_THUMB_1);
    for (const url of [SAMPLE_THUMB_2, SAMPLE_FULL_2]) {
      const photos = buildPlacePhotos(details, SAMPLE_FULL_2, failed);
      const hero = selectActiveHeroCandidate(buildHeroCandidates(details, photos, SAMPLE_FULL_2), failed);
      expect(hero?.url).toBe(url);
      expect(photos).toHaveLength(1);
      expect(photos[hero!.photoIndex].fullUrl).toBe(url);
      failed.add(url);
    }
    expect(buildPlacePhotos(details, SAMPLE_FULL_2, failed)).toEqual([]);
  });

  it('drops non-allowlisted / insecure image URLs from gallery and hero candidates', () => {
    const details: PlaceDetails = {
      title: 'Malicious Test',
      heroImageUrl: 'https://evil.example.com/tracker.jpg',
      photos: [
        {
          thumbUrl: 'http://upload.wikimedia.org/insecure.jpg',
          fullUrl: 'javascript:alert(1)',
        },
        {
          thumbUrl: SAMPLE_THUMB_2,
          fullUrl: SAMPLE_FULL_2,
          commonsUrl: 'https://commons.wikimedia.org/wiki/File:Shibuya.jpg',
        },
      ],
      nearby: [],
      source: 'wikipedia',
    };

    const photos = buildPlacePhotos(details);
    expect(photos).toHaveLength(1);
    expect(photos[0].fullUrl).toBe(SAMPLE_FULL_2);

    const candidates = buildHeroCandidates(details, photos);
    expect(candidates.every((c) => c.url.startsWith('https://upload.wikimedia.org/'))).toBe(true);
  });

  it('returns empty candidates for open-ocean null details so Tier 3 fallback renders immediately', () => {
    const photos = buildPlacePhotos(null);
    expect(photos).toEqual([]);
    const candidates = buildHeroCandidates(null, photos);
    expect(selectActiveHeroCandidate(candidates, new Set())).toBeNull();
  });

  it('maps solar elevation deterministically to daylight / golden / twilight / night themes', () => {
    expect(getHeroFallbackTheme(32)).toBe('daylight');
    expect(getHeroFallbackTheme(6)).toBe('daylight');
    expect(getHeroFallbackTheme(2)).toBe('golden');
    expect(getHeroFallbackTheme(-0.833)).toBe('golden');
    expect(getHeroFallbackTheme(-5)).toBe('twilight');
    expect(getHeroFallbackTheme(-12)).toBe('twilight');
    expect(getHeroFallbackTheme(-25)).toBe('night');
    expect(getHeroFallbackTheme(Number.NaN)).toBe('daylight');
  });
});

describe('https URL safety sanitizers', () => {
  it('validates official website URLs strictly as https without credentials', () => {
    expect(sanitizeOfficialWebsite('https://www.metro.tokyo.lg.jp/')).toBe(
      'https://www.metro.tokyo.lg.jp/',
    );
    expect(sanitizeOfficialWebsite('http://example.com')).toBeUndefined();
    expect(sanitizeOfficialWebsite('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeOfficialWebsite('data:text/html,hi')).toBeUndefined();
    expect(sanitizeOfficialWebsite('https://user:pass@example.com')).toBeUndefined();
    expect(sanitizeOfficialWebsite('https://localhost/admin')).toBeUndefined();
  });

  it('validates Wikimedia Commons / Wikipedia attribution links strictly', () => {
    expect(
      sanitizeCommonsUrl('https://commons.wikimedia.org/wiki/File:Tokyo_Tower.jpg'),
    ).toBe('https://commons.wikimedia.org/wiki/File:Tokyo_Tower.jpg');
    expect(sanitizeCommonsUrl('//commons.wikimedia.org/wiki/File:Fuji.jpg')).toBe(
      'https://commons.wikimedia.org/wiki/File:Fuji.jpg',
    );
    expect(sanitizeCommonsUrl('https://evil.org/wiki/File:Fake.jpg')).toBeUndefined();
    expect(sanitizeCommonsUrl('https://commons.wikimedia.org/w/index.php')).toBeUndefined();
    expect(sanitizeCommonsUrl('http://commons.wikimedia.org/wiki/File:A.jpg')).toBeUndefined();
  });
});

describe('weather C/F conversion, wind & 3-day forecast helpers', () => {
  it('converts Celsius to Fahrenheit accurately including 0°C and -40°C', () => {
    expect(convertTempC(0, 'C')).toBe(0);
    expect(convertTempC(0, 'F')).toBe(32);
    expect(convertTempC(100, 'F')).toBe(212);
    expect(convertTempC(-40, 'F')).toBe(-40);

    expect(formatTemp(12.4, 'C', 1)).toBe('12.4°C');
    expect(formatTemp(12.4, 'F', 1)).toBe('54.3°F');
    expect(formatTemp(20, 'C', 0)).toBe('20°C');
    expect(formatTemp(20, 'F', 0)).toBe('68°F');
  });

  it('never shows a negative zero for a temperature that rounds to zero', () => {
    expect(formatTemp(-0.04, 'C', 1)).toBe('0.0°C');
    expect(formatTemp(-17.8, 'F', 1)).toBe('0.0°F');
    expect(formatTemp(-0.4, 'C', 0)).toBe('0°C');
    expect(formatTemp(-0.06, 'C', 1)).toBe('-0.1°C');
  });

  it('formats wind speed in km/h or mph and extracts local ISO clock times', () => {
    expect(formatWind(20, 315, 'C')).toBe('20 km/h NW');
    expect(formatWind(20, 315, 'F')).toBe('12 mph NW');
    expect(formatWind(20, null, 'C')).toBe('20 km/h');
    expect(formatTemp(null, 'C', 0)).toBe('—');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(91.6)).toBe('92%');
    expect(formatPressure(null)).toBe('— hPa');
    expect(formatPressure(1008.6)).toBe('1009 hPa');

    expect(formatLocalIsoTime('2026-12-14T06:41')).toBe('06:41');
    expect(formatLocalIsoTime('invalid')).toBeNull();
    expect(formatLocalIsoTime(null)).toBeNull();
  });

  it('formats forecast day labels deterministically in UTC', () => {
    expect(formatForecastDayLabel('2026-12-15', '2026-12-15')).toBe('Today');
    // 2026-12-16 is Wednesday, 2026-12-17 is Thursday
    expect(formatForecastDayLabel('2026-12-16', '2026-12-15')).toBe('Wed');
    expect(formatForecastDayLabel('2026-12-17', '2026-12-15')).toBe('Thu');
    expect(formatForecastDayLabel('2026-12-17', null)).toBe('Thu');
  });

  it('detects when Wikipedia summaries should be line-clamped', () => {
    expect(shouldClampSummary('Short blurb.')).toBe(false);
    expect(shouldClampSummary('A'.repeat(181))).toBe(true);
    expect(shouldClampSummary(null)).toBe(false);
  });
});

describe('keyed selection stability & nearby place conversion', () => {
  it('keeps place selection key stable across telemetry ticks and changes on new selection', () => {
    const tick1 = makeInspection({ solarAltitudeDeg: 28.5, localSolarTime: '11:45 LST' });
    const tick2 = makeInspection({ solarAltitudeDeg: 28.6, localSolarTime: '11:46 LST' });
    expect(getPlaceSelectionKey(tick1)).toBe(getPlaceSelectionKey(tick2));

    const oceanClick = makeInspection({ matchedLocation: undefined, lat: 12.345, lon: -145.678, isOcean: true });
    expect(getPlaceSelectionKey(oceanClick)).toBe('geo:12.35,-145.68');
    expect(getPlaceSelectionKey(oceanClick)).not.toBe(getPlaceSelectionKey(tick1));
    expect(getPlaceSelectionKey(null)).toBeNull();
  });

  it('builds title-mode requests for matched locations and coordinate requests for raw globe clicks', () => {
    const locReq = buildPlaceDetailsRequest(makeInspection());
    expect(locReq).toEqual({
      title: 'Tokyo',
      lat: 35.6762,
      lon: 139.6503,
      cc: 'JP',
    });

    const clickReq = buildPlaceDetailsRequest(
      makeInspection({ matchedLocation: undefined, lat: 48.8566, lon: 2.3522 }),
    );
    expect(clickReq).toEqual({ lat: 48.86, lon: 2.35 });
  });

  it('converts a NearbyPlace into a flyable GeoLocation with GEBCO null-safe elevation', () => {
    const nearby: NearbyPlace = {
      title: 'Senso-ji',
      description: 'Ancient Buddhist temple in Asakusa',
      lat: 35.7148,
      lon: 139.7967,
      distanceKm: 5.2,
      thumbnailUrl: SAMPLE_THUMB_2,
      wikiTitle: 'Sensō-ji',
      countryCode: 'JP',
    };
    const loc = nearbyPlaceToGeoLocation(nearby, {
      parentCountry: 'Japan',
      parentCountryCode: 'JP',
      parentRegion: 'Asia',
      parentName: 'Tokyo',
    });
    expect(loc.name).toBe('Senso-ji');
    expect(loc.wikiTitle).toBe('Sensō-ji');
    expect(loc.elevationM).toBeNull();
    expect(loc.country).toBe('Japan');
    expect(loc.countryCode).toBe('JP');
    expect(loc.thumbnailUrl).toBe(SAMPLE_THUMB_2);
    expect(loc.source).toBe('remote');
  });

  it('filters failed gallery thumbnails by thumbUrl so pre-hydration index-0 errors never hide hydrated lead photos', () => {
    const preHydrationUrl =
      'https://upload.wikimedia.org/wikipedia/commons/thumb/9/99/Broken_PreHydration.jpg/330px-Broken_PreHydration.jpg';
    const failedUrls = new Set<string>([preHydrationUrl]);

    // Pre-hydration: single broken fallback thumb at index 0 is hidden
    const prePhotos = buildPlacePhotos(null, preHydrationUrl);
    expect(filterVisibleGalleryThumbs(prePhotos, failedUrls)).toEqual([]);

    // Post-hydration: hydrated gallery arrives with fresh lead photo at index 0 -> MUST remain visible
    const hydratedPhotos = [
      { thumbUrl: SAMPLE_THUMB_1, fullUrl: SAMPLE_HERO, caption: 'Hydrated lead' },
      { thumbUrl: SAMPLE_THUMB_2, fullUrl: SAMPLE_FULL_2, caption: 'Second photo' },
    ];
    const visible = filterVisibleGalleryThumbs(hydratedPhotos, failedUrls);
    expect(visible.map((v) => ({ index: v.index, thumbUrl: v.photo.thumbUrl }))).toEqual([
      { index: 0, thumbUrl: SAMPLE_THUMB_1 },
      { index: 1, thumbUrl: SAMPLE_THUMB_2 },
    ]);

    // Failing photo 0's exact URL hides only photo 0 while preserving original lightbox index 1 for photo 1
    const afterLeadFail = filterVisibleGalleryThumbs(
      hydratedPhotos,
      new Set([preHydrationUrl, SAMPLE_THUMB_1]),
    );
    expect(afterLeadFail.map((v) => ({ index: v.index, thumbUrl: v.photo.thumbUrl }))).toEqual([
      { index: 1, thumbUrl: SAMPLE_THUMB_2 },
    ]);
  });

  it('renders Overhead Passes section with filter pills and Watch actions on the place card', () => {
    const html = renderToStaticMarkup(
      createElement(PlaceDetailsPanel, {
        inspection: makeInspection(),
        details: null,
        detailsLoading: false,
        weather: null,
        weatherLoading: false,
        weatherUnit: 'C',
        simulationDateMs: Date.parse('2026-12-27T12:00:00Z'),
        onWatchSatellitePass: () => {},
        onToggleWeatherUnit: () => {},
        onZoomCloser: () => {},
        onStartMeasure: () => {},
        onClear: () => {},
        onOpenLightbox: () => {},
        onSelectNearbyPlace: () => {},
      }),
    );
    expect(html).toContain('data-testid="place-satellite-passes"');
    expect(html).toContain('Overhead Passes');
    expect(html).toContain('data-testid="pass-filter-all"');
    expect(html).toContain('data-testid="pass-filter-visible"');
    expect(html).toContain('data-testid="place-pass-item"');
    expect(html).toContain('data-testid="place-pass-watch-btn"');
  });

  /** The card of a place without a time zone, with passes of the given satellites or else of all. */
  const cardAt = (
    place: Partial<SurfaceInspection>,
    time: string,
    more: Partial<Parameters<typeof PlaceDetailsPanel>[0]> = {},
  ): string =>
    renderToStaticMarkup(
      createElement(PlaceDetailsPanel, {
        inspection: makeInspection({ matchedLocation: undefined, ...place }),
        details: null,
        detailsLoading: false,
        weather: null,
        weatherLoading: false,
        weatherUnit: 'C',
        simulationDateMs: Date.parse(time),
        onWatchSatellitePass: () => {},
        onToggleWeatherUnit: () => {},
        onZoomCloser: () => {},
        onStartMeasure: () => {},
        onClear: () => {},
        onOpenLightbox: () => {},
        onSelectNearbyPlace: () => {},
        ...more,
      }),
    );

  it('says when to look for a pass that can only partly be seen, and marks times far from the orbit data as rough', () => {
    const austin = { lat: 30.2672, lon: -97.7431 };
    const iss = { satellitePassSources: [passSource(ISS_RECORD)] };
    // Before dawn, the ISS leaves Earth's shadow high up and can be seen from then on.
    const soon = cardAt(austin, '2027-01-03T11:40:00Z', iss);
    expect(soon).toMatch(/data-testid="place-pass-seen"[^>]*>See it 11:54–11:57 UTC, up to 6\d°</);
    expect(soon).not.toContain('Rough times');
    expect(soon).not.toContain('≈');

    const eclipseDay = cardAt(austin, '2027-08-02T10:00:00Z');
    expect(eclipseDay).toContain('≈ Rough times');
    expect(eclipseDay).toMatch(/<span>≈ [^<]*\d\d:\d\d UTC<\/span>/);
    expect(eclipseDay).toMatch(/aria-label="Watch [^"]* pass at about /);
    // A time to go and look would promise more than the orbit data can tell.
    expect(eclipseDay).not.toContain('See it');
  });

  it('calls NOAA-20 and Sentinel-2A too faint, and does not count them as visible', () => {
    const dim = buildFallbackPassSources().filter((s) => s.noradId === 43013 || s.noradId === 40697);
    const card = cardAt({ lat: -33.9249, lon: 18.4241 }, '2027-01-01T18:00:00Z', { satellitePassSources: dim });
    expect(card).toContain('>Too faint<');
    expect(card).toContain('Visible (0)');
    expect(card).not.toContain('See it');
  });

  it('shows the height of the point itself rather than that of the article about it', () => {
    // Svalbard's listed point is its main town; Wikidata gives the islands' highest peak.
    const svalbard = getLocationById('svalbard')!;
    const card = cardAt({ lat: svalbard.lat, lon: svalbard.lon, matchedLocation: svalbard }, '2027-01-01T00:00:00Z', {
      details: { title: 'Svalbard', photos: [], nearby: [], facts: { elevationM: 1713 }, source: 'wikipedia' },
    });
    expect(card).toContain(`+${svalbard.elevationM} m`);
    expect(card).not.toContain('1,713');
  });

  it('suppresses contradictory live sunrise/sunset and labels current conditions clearly during time travel', () => {
    const html = renderToStaticMarkup(
      createElement(PlaceDetailsPanel, {
        inspection: makeInspection(),
        details: null,
        detailsLoading: false,
        weather: SAMPLE_WEATHER,
        weatherLoading: false,
        weatherUnit: 'C',
        simulationDateMs: Date.parse('2026-06-21T12:00:00Z'),
        onToggleWeatherUnit: () => {},
        onZoomCloser: () => {},
        onStartMeasure: () => {},
        onClear: () => {},
        onOpenLightbox: () => {},
        onSelectNearbyPlace: () => {},
      }),
    );
    expect(html).toContain('data-testid="weather-live-notice"');
    expect(html).toContain('Current real-world conditions');
    expect(html).not.toContain('Rise 08:43');
    expect(html).not.toContain('Set 16:59');
    expect(html).not.toContain('>Today<');
    expect(html).toContain('Dec 27');
    expect(html).toContain('H 8°C');
    expect(html).toContain('data-testid="place-solar-ephemeris"');
  });

  it('preserves Open-Meteo sunrise/sunset and Today label when simulated date matches the forecast date', () => {
    const html = renderToStaticMarkup(
      createElement(PlaceDetailsPanel, {
        inspection: makeInspection(),
        details: null,
        detailsLoading: false,
        weather: SAMPLE_WEATHER,
        weatherLoading: false,
        weatherUnit: 'C',
        simulationDateMs: Date.parse('2026-12-27T12:00:00Z'),
        onToggleWeatherUnit: () => {},
        onZoomCloser: () => {},
        onStartMeasure: () => {},
        onClear: () => {},
        onOpenLightbox: () => {},
        onSelectNearbyPlace: () => {},
      }),
    );
    expect(html).not.toContain('Current real-world conditions');
    expect(html).toContain('Rise 08:43');
    expect(html).toContain('Set 16:59');
    expect(html).toContain('>Today<');
  });

  it('omits empty weather-submeta container when daily highs/lows are absent during time travel', () => {
    const html = renderToStaticMarkup(
      createElement(PlaceDetailsPanel, {
        inspection: makeInspection(),
        details: null,
        detailsLoading: false,
        weather: { ...SAMPLE_WEATHER, dailyHighC: null, dailyLowC: null },
        weatherLoading: false,
        weatherUnit: 'C',
        simulationDateMs: Date.parse('2026-06-21T12:00:00Z'),
        onToggleWeatherUnit: () => {},
        onZoomCloser: () => {},
        onStartMeasure: () => {},
        onClear: () => {},
        onOpenLightbox: () => {},
        onSelectNearbyPlace: () => {},
      }),
    );
    expect(html).toContain('data-testid="weather-live-notice"');
    expect(html).not.toContain('weather-submeta');
  });
});

