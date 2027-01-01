import { memo, useMemo, useState } from 'react';
import {
  countryCodeFromName,
  getCountryByCode,
  getFlagEmoji,
  getFlagSvgUrl,
} from '@/data/countries';
import {
  computeSolarRiseSet,
  getAntipode,
  getClimateBand,
  getLocalSolarDayStartUtcMs,
} from '@/engine/AstronomySystem';
import { degreesToCompass, formatCoordDD } from '@/engine/math/geo';
import {
  canStillBeSeen,
  formatPassCountdown,
  formatPassDuration,
  formatPassStartTime,
  formatSeenSpan,
  passPredictionBucket,
  predictSatellitePasses,
  selectDisplayPasses,
  type SatellitePassSource,
} from '@/engine/satellitePasses';
import { describeWmoWeatherCode } from '@/services/weatherService';
import type {
  CountryProfile,
  NearbyPlace,
  PlaceDetails,
  PlacePhoto,
  SatellitePass,
  SatellitePassVisibility,
  SolarRiseSetInfo,
  SurfaceInspection,
  SurfaceWeather,
} from '@/types/terra';
import {
  buildHeroCandidates,
  buildPlacePhotos,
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
  formatLocalIsoDate,
  formatLocalIsoTime,
  formatLocalWallClock,
  formatPercent,
  formatPressure,
  formatTemp,
  formatWind,
  getHeroFallbackTheme,
  MISSING_VALUE,
  sanitizeCommonsUrl,
  sanitizeImageUrl,
  sanitizeOfficialWebsite,
  sanitizeWikipediaUrl,
  selectActiveHeroCandidate,
  shouldClampSummary,
} from './placeFormatters';

export interface PlaceDetailsPanelProps {
  inspection: SurfaceInspection;
  details: PlaceDetails | null;
  detailsLoading: boolean;
  weather: SurfaceWeather | null;
  weatherLoading: boolean;
  weatherUnit: 'C' | 'F';
  simulationDateMs: number;
  isLiveUtc?: boolean;
  satellitePassSources?: readonly SatellitePassSource[];
  onWatchSatellitePass?: (pass: SatellitePass) => void;
  onToggleWeatherUnit: () => void;
  onZoomCloser: () => void;
  onStartMeasure: () => void;
  onClear: () => void;
  onOpenLightbox: (photos: PlacePhoto[], index: number, openerEl: HTMLElement | null) => void;
  onSelectNearbyPlace: (place: NearbyPlace) => void;
}

const WEATHER_LIVE_DRIFT_MS = 6 * 3_600_000;

const PASS_BADGES: Record<SatellitePassVisibility, { label: string; title: string }> = {
  visible: { label: 'Visible', title: 'Sunlit spacecraft in a dark sky — visible to the naked eye' },
  faint: { label: 'Too faint', title: 'Sunlit spacecraft in a dark sky, but usually too dim for the naked eye' },
  eclipsed: { label: 'Shadow', title: 'In Earth’s shadow while the sky is dark' },
  daylight: { label: 'Daylight', title: 'Overhead during daytime or bright twilight' },
};

const EMPTY_NEARBY: readonly NearbyPlace[] = [];

function formatCategoryBadge(inspection: SurfaceInspection): string {
  const loc = inspection.matchedLocation;
  if (loc?.source === 'coordinates') {
    return inspection.isOcean ? 'Open Ocean' : 'Coordinates';
  }
  if (loc?.category) {
    return loc.category.charAt(0).toUpperCase() + loc.category.slice(1);
  }
  return inspection.isOcean ? 'Open Ocean' : 'Surface';
}

interface PlaceCountryCardProps {
  countryProfile: CountryProfile;
}

const PlaceCountryCard = memo(function PlaceCountryCard({ countryProfile }: PlaceCountryCardProps) {
  const [flagFailed, setFlagFailed] = useState(false);
  const flagSvgUrl = getFlagSvgUrl(countryProfile.code);
  const flagEmoji = getFlagEmoji(countryProfile.code);

  return (
    <div data-testid="place-country-card" className="place-country-card">
      <div className="place-country-head">
        <div className="place-flag-wrap">
          {flagSvgUrl && !flagFailed ? (
            <img
              src={flagSvgUrl}
              alt={`${countryProfile.name} flag`}
              className="place-flag-img"
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onError={() => setFlagFailed(true)}
            />
          ) : (
            <span className="place-flag-emoji" aria-hidden="true">
              {flagEmoji || countryProfile.code}
            </span>
          )}
        </div>
        <div className="place-country-titles">
          <span className="place-country-name">{countryProfile.name}</span>
          <span className="place-country-region">
            {countryProfile.subregion && countryProfile.subregion !== countryProfile.region
              ? `${countryProfile.region} · ${countryProfile.subregion}`
              : countryProfile.region}
          </span>
        </div>
        <span className="place-country-iso mono">{countryProfile.code}</span>
      </div>

      <div className="place-country-grid">
        {countryProfile.capital && (
          <div className="place-kv">
            <span className="place-kv-label">Capital</span>
            <span className="place-kv-value">{countryProfile.capital}</span>
          </div>
        )}
        {countryProfile.population !== undefined && (
          <div className="place-kv">
            <span className="place-kv-label">Population</span>
            <span className="place-kv-value mono">
              {formatCompactNumber(countryProfile.population)}
            </span>
          </div>
        )}
        {countryProfile.areaKm2 !== undefined && (
          <div className="place-kv">
            <span className="place-kv-label">Area</span>
            <span className="place-kv-value mono">
              {formatAreaKm2(countryProfile.areaKm2)}
            </span>
          </div>
        )}
        {countryProfile.currency && (
          <div className="place-kv">
            <span className="place-kv-label">Currency</span>
            <span className="place-kv-value">{countryProfile.currency}</span>
          </div>
        )}
        {countryProfile.languages && countryProfile.languages.length > 0 && (
          <div className="place-kv is-wide">
            <span className="place-kv-label">Languages</span>
            <span className="place-kv-value">
              {countryProfile.languages.slice(0, 4).join(', ')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

interface PlaceSolarEphemerisCardProps {
  solarEphemeris: SolarRiseSetInfo | null;
  effectiveTimeZone: string | null;
  climateBand: string | null;
  antipode: { lat: number; lon: number } | null;
}

const PlaceSolarEphemerisCard = memo(function PlaceSolarEphemerisCard({
  solarEphemeris,
  effectiveTimeZone,
  climateBand,
  antipode,
}: PlaceSolarEphemerisCardProps) {
  const sunriseLabel = solarEphemeris
    ? solarEphemeris.polarState === 'polar-day'
      ? '24h Sun'
      : solarEphemeris.polarState === 'polar-night'
        ? 'No Sunrise'
        : formatInstantInZone(solarEphemeris.sunriseUtcMs, effectiveTimeZone)
    : '—';

  const sunsetLabel = solarEphemeris
    ? solarEphemeris.polarState === 'polar-day'
      ? 'No Sunset'
      : solarEphemeris.polarState === 'polar-night'
        ? '24h Night'
        : formatInstantInZone(solarEphemeris.sunsetUtcMs, effectiveTimeZone)
    : '—';

  return (
    <div data-testid="place-solar-ephemeris" className="place-ephemeris-card">
      <div className="place-card-head">
        <span className="place-section-kicker mono">Solar Ephemeris & Geography</span>
        {climateBand && <span className="place-climate-pill mono">{climateBand}</span>}
      </div>
      <div className="place-ephemeris-grid">
        <div className="place-kv">
          <span className="place-kv-label">Sunrise</span>
          <span className="place-kv-value mono">{sunriseLabel}</span>
        </div>
        <div className="place-kv">
          <span className="place-kv-label">Sunset</span>
          <span className="place-kv-value mono">{sunsetLabel}</span>
        </div>
        <div className="place-kv">
          <span className="place-kv-label">Daylight</span>
          <span className="place-kv-value mono">
            {solarEphemeris
              ? formatDaylightDuration(solarEphemeris.daylightMinutes, solarEphemeris.polarState)
              : '—'}
          </span>
        </div>
        <div className="place-kv">
          <span className="place-kv-label">Solar Noon Max</span>
          <span className="place-kv-value mono">
            {solarEphemeris
              ? `${solarEphemeris.solarNoonAltDeg >= 0 ? '+' : ''}${solarEphemeris.solarNoonAltDeg.toFixed(1)}°`
              : '—'}
          </span>
        </div>
        <div className="place-kv is-wide">
          <span className="place-kv-label">Antipode</span>
          <span className="place-kv-value mono">{formatAntipodeCoords(antipode)}</span>
        </div>
      </div>
    </div>
  );
});

interface PlaceWeatherSectionProps {
  weather: SurfaceWeather | null;
  weatherLoading: boolean;
  weatherUnit: 'C' | 'F';
  isTimeMismatched: boolean;
  onToggleWeatherUnit: () => void;
}

const PlaceWeatherSection = memo(function PlaceWeatherSection({
  weather,
  weatherLoading,
  weatherUnit,
  isTimeMismatched,
  onToggleWeatherUnit,
}: PlaceWeatherSectionProps) {
  const displayTemp = weather ? formatTemp(weather.temperatureC, weatherUnit, 1) : null;
  const displayFeels = weather ? formatTemp(weather.apparentTempC, weatherUnit, 0) : null;
  const displayWind = weather
    ? formatWind(weather.windSpeedKmh, weather.windDirectionDeg, weatherUnit)
    : null;
  const hasHighLow = weather !== null && weather.dailyHighC !== null && weather.dailyLowC !== null;
  const weatherSunrise = formatLocalIsoTime(weather?.sunriseLocal);
  const weatherSunset = formatLocalIsoTime(weather?.sunsetLocal);
  const showWeatherRiseSet = !isTimeMismatched && Boolean(weatherSunrise && weatherSunset);
  const dailyForecast = weather?.dailyForecast.slice(0, 3) ?? [];

  return (
    <div id="weather-strip" className="weather-strip">
      <div className="weather-head">
        <span className="metric-label">Live Surface Weather</span>
        <button
          id="weather-unit-toggle"
          type="button"
          className="unit-toggle mono"
          onClick={onToggleWeatherUnit}
          aria-label={`Switch temperature and wind units to ${weatherUnit === 'C' ? 'Fahrenheit and mph' : 'Celsius and km/h'}`}
          aria-pressed={weatherUnit === 'F'}
          title="Switch between Celsius/km·h and Fahrenheit/mph"
        >
          <span className={weatherUnit === 'C' ? 'is-active' : ''} aria-hidden="true">
            °C
          </span>
          <span aria-hidden="true">|</span>
          <span className={weatherUnit === 'F' ? 'is-active' : ''} aria-hidden="true">
            °F
          </span>
        </button>
      </div>

      {weatherLoading && !weather ? (
        <div className="weather-loading mono">Syncing live weather telemetry…</div>
      ) : weather ? (
        <>
          {isTimeMismatched && (
            <div data-testid="weather-live-notice" className="weather-live-notice mono">
              Current real-world conditions
            </div>
          )}
          <div className="weather-primary">
            <span id="weather-temp" className="weather-temp mono">
              {displayTemp}
            </span>
            <span className="weather-cond">{describeWmoWeatherCode(weather.weatherCode) ?? MISSING_VALUE}</span>
            <span className="weather-feels mono">Feels {displayFeels}</span>
          </div>
          <div className="weather-meta mono">
            <span>Wind {displayWind}</span>
            <span>·</span>
            <span>Clouds {formatPercent(weather.cloudCoverPct)}</span>
            <span>·</span>
            <span>{formatPressure(weather.pressureHpa)}</span>
          </div>
          {(hasHighLow || showWeatherRiseSet) && (
            <div className="weather-submeta mono">
              {hasHighLow && (
                <span>
                  H {formatTemp(weather.dailyHighC, weatherUnit, 0)} · L{' '}
                  {formatTemp(weather.dailyLowC, weatherUnit, 0)}
                </span>
              )}
              {showWeatherRiseSet && (
                <span>
                  Rise {weatherSunrise} · Set {weatherSunset}
                </span>
              )}
            </div>
          )}

          {dailyForecast.length > 0 && (
            <div data-testid="weather-forecast" className="weather-forecast">
              {dailyForecast.map((day) => (
                <div key={day.date} className="weather-forecast-row">
                  <span className="weather-fc-day mono">
                    {formatForecastDayLabel(
                      day.date,
                      isTimeMismatched ? null : weather.forecastDateLocal,
                      isTimeMismatched,
                    )}
                  </span>
                  <span className="weather-fc-cond">{describeWmoWeatherCode(day.weatherCode) ?? MISSING_VALUE}</span>
                  <span className="weather-fc-extra mono">
                    {day.precipProbMax !== null && day.precipProbMax > 0
                      ? `${Math.round(day.precipProbMax)}%`
                      : day.uvIndexMax !== null
                        ? `UV ${Math.round(day.uvIndexMax)}`
                        : ''}
                  </span>
                  <span className="weather-fc-temps mono">
                    <span>{formatTemp(day.tempMaxC, weatherUnit, 0)}</span>
                    <span className="weather-fc-low">
                      {formatTemp(day.tempMinC, weatherUnit, 0)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="weather-loading mono">Live weather temporarily unavailable</div>
      )}
    </div>
  );
});

interface PlaceNearbySectionProps {
  nearbyPlaces: readonly NearbyPlace[];
  onSelectNearbyPlace: (place: NearbyPlace) => void;
}

const PlaceNearbySection = memo(function PlaceNearbySection({
  nearbyPlaces,
  onSelectNearbyPlace,
}: PlaceNearbySectionProps) {
  const [failedNearbyKeys, setFailedNearbyKeys] = useState<ReadonlySet<string>>(() => new Set());

  const markNearbyThumbFailed = (key: string) => {
    setFailedNearbyKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  return (
    <div data-testid="place-nearby-list" className="place-nearby-section">
      <div className="place-card-head">
        <span className="place-section-kicker mono">Nearby Notable Places</span>
        <span className="place-nearby-count mono">{nearbyPlaces.length}</span>
      </div>
      <div className="place-nearby-items">
        {nearbyPlaces.map((nearby) => {
          const key = `${nearby.wikiTitle}-${nearby.lat.toFixed(4)}-${nearby.lon.toFixed(4)}`;
          const thumb = !failedNearbyKeys.has(key)
            ? sanitizeImageUrl(nearby.thumbnailUrl)
            : undefined;

          return (
            <button
              key={key}
              type="button"
              data-testid="place-nearby-item"
              className="place-nearby-item"
              onClick={() => onSelectNearbyPlace(nearby)}
            >
              <span className="place-nearby-thumb" aria-hidden="true">
                {thumb ? (
                  <img
                    src={thumb}
                    alt=""
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => markNearbyThumbFailed(key)}
                  />
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                    <circle cx="12" cy="10" r="3" />
                  </svg>
                )}
              </span>
              <span className="place-nearby-text">
                <span className="place-nearby-title">{nearby.title}</span>
                {nearby.description && (
                  <span className="place-nearby-desc">{nearby.description}</span>
                )}
              </span>
              <span className="place-nearby-dist mono">
                {formatDistanceKm(nearby.distanceKm)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
});

export const PlaceDetailsPanel = memo(function PlaceDetailsPanel({
  inspection,
  details,
  detailsLoading,
  weather,
  weatherLoading,
  weatherUnit,
  simulationDateMs,
  isLiveUtc = true,
  satellitePassSources,
  onWatchSatellitePass,
  onToggleWeatherUnit,
  onZoomCloser,
  onStartMeasure,
  onClear,
  onOpenLightbox,
  onSelectNearbyPlace,
}: PlaceDetailsPanelProps) {
  const [failedHeroUrls, setFailedHeroUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [loadedHeroUrl, setLoadedHeroUrl] = useState<string | null>(null);
  const [failedThumbUrls, setFailedThumbUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [visiblePassesOnly, setVisiblePassesOnly] = useState(false);

  const matchedLocation = inspection.matchedLocation;
  const placeTitle =
    matchedLocation?.name ??
    details?.title ??
    (inspection.isOcean ? 'Open Ocean Surface' : 'Terrestrial Surface');

  // Photos & 3-tier resilient hero pipeline
  const photos = useMemo(
    () => buildPlacePhotos(details, matchedLocation?.thumbnailUrl, failedHeroUrls),
    [details, matchedLocation?.thumbnailUrl, failedHeroUrls],
  );
  const heroCandidates = useMemo(
    () => buildHeroCandidates(details, photos, matchedLocation?.thumbnailUrl),
    [details, photos, matchedLocation?.thumbnailUrl],
  );
  const activeHero = useMemo(
    () => selectActiveHeroCandidate(heroCandidates, failedHeroUrls),
    [heroCandidates, failedHeroUrls],
  );

  const visibleThumbs = useMemo(
    () => filterVisibleGalleryThumbs(photos, failedThumbUrls),
    [photos, failedThumbUrls],
  );

  const heroTheme = getHeroFallbackTheme(inspection.solarAltitudeDeg);
  const effectiveTimeZone = weather?.timezone || matchedLocation?.timezone || null;
  // The height of the point itself first: the article's can be another one, such as the highest peak of Svalbard.
  const effectiveElevationM =
    matchedLocation?.elevationM ?? details?.facts?.elevationM ?? inspection.elevationM;

  // Live local wall-clock time
  const localClock = useMemo(
    () =>
      formatLocalWallClock(
        simulationDateMs,
        effectiveTimeZone,
        inspection.lon,
        inspection.localSolarTime,
        weather?.utcOffsetSeconds,
      ),
    [
      simulationDateMs,
      effectiveTimeZone,
      inspection.lon,
      inspection.localSolarTime,
      weather?.utcOffsetSeconds,
    ],
  );

  const simLocalDate = useMemo(
    () =>
      formatLocalIsoDate(
        simulationDateMs,
        effectiveTimeZone,
        inspection.lon,
        weather?.utcOffsetSeconds,
      ),
    [simulationDateMs, effectiveTimeZone, inspection.lon, weather?.utcOffsetSeconds],
  );
  const isWeatherTimeMismatched = Boolean(
    (weather?.forecastDateLocal && simLocalDate !== weather.forecastDateLocal) ||
      (!isLiveUtc && Math.abs(simulationDateMs - Date.now()) > WEATHER_LIVE_DRIFT_MS),
  );

  // Country profile lookup (offline ISO-3166 table)
  const countryCode =
    matchedLocation?.countryCode ??
    details?.countryCode ??
    countryCodeFromName(matchedLocation?.country) ??
    null;
  const countryProfile = useMemo(() => getCountryByCode(countryCode), [countryCode]);

  // Deterministic solar ephemeris (memoized per place + local solar day to avoid 4Hz recompute)
  const solarDayStartMs = getLocalSolarDayStartUtcMs(inspection.lon, new Date(simulationDateMs));
  const latKey = Math.round(inspection.lat * 10_000) / 10_000;
  const lonKey = Math.round(inspection.lon * 10_000) / 10_000;

  const solarEphemeris = useMemo(
    () => computeSolarRiseSet(latKey, lonKey, new Date(solarDayStartMs + 43_200_000)),
    [latKey, lonKey, solarDayStartMs],
  );
  const climateBand = useMemo(() => getClimateBand(inspection.lat), [inspection.lat]);
  const antipode = useMemo(() => getAntipode(inspection.lat, inspection.lon), [inspection.lat, inspection.lon]);

  // Overhead satellite passes (memoized per ~1 km cell, 10-min bucket, and set of orbits)
  const passLatKey = Math.round(inspection.lat * 100) / 100;
  const passLonKey = Math.round(inspection.lon * 100) / 100;
  const passBucketMs = passPredictionBucket(simulationDateMs);
  const allSatellitePasses = useMemo(
    () => predictSatellitePasses(passLatKey, passLonKey, passBucketMs, satellitePassSources),
    [passLatKey, passLonKey, passBucketMs, satellitePassSources],
  );
  const visiblePassCount = useMemo(
    () => allSatellitePasses.filter((p) => canStillBeSeen(p, simulationDateMs)).length,
    [allSatellitePasses, simulationDateMs],
  );
  const displayedPasses = useMemo(
    () =>
      selectDisplayPasses(allSatellitePasses, {
        visibleOnly: visiblePassesOnly,
        limit: 4,
        nowMs: simulationDateMs,
      }),
    [allSatellitePasses, visiblePassesOnly, simulationDateMs],
  );

  // Summary & attribution
  const wikiExtract = details?.extract?.trim() || '';
  const curatedSummary = matchedLocation?.summary?.trim() || '';
  const summaryText = wikiExtract || curatedSummary;
  const fallbackGeoSummary = !summaryText && !detailsLoading
    ? `${inspection.isOcean ? 'Open ocean' : 'Terrestrial surface'} coordinates in the ${climateBand ?? 'global'} zone, ${Math.round(inspection.nearestLocation.distanceKm).toLocaleString('en-US')} km from ${inspection.nearestLocation.location.name}.`
    : '';
  const displaySummary = summaryText || fallbackGeoSummary;
  const canClampSummary = shouldClampSummary(displaySummary);
  const wikiUrl = sanitizeWikipediaUrl(details?.wikipediaUrl);
  const commonsUrl = useMemo(() => {
    for (const p of photos) {
      const safe = sanitizeCommonsUrl(p.commonsUrl);
      if (safe) return safe;
    }
    return undefined;
  }, [photos]);

  // Merged Wikidata + curated Quick Facts
  const mergedPopulation = formatCompactNumber(
    details?.facts?.population ?? matchedLocation?.population,
  );
  const mergedArea = formatAreaKm2(details?.facts?.areaKm2);
  const mergedHeight = formatHeightM(details?.facts?.heightM);
  const inceptionYear = details?.facts?.inceptionYear;
  const isUnesco = details?.facts?.isUnescoHeritage === true;
  const officialWebsite = sanitizeOfficialWebsite(details?.facts?.officialWebsite);

  const extraFacts: { label: string; value: string }[] = [];
  if (mergedPopulation) extraFacts.push({ label: 'Population', value: mergedPopulation });
  if (mergedArea) extraFacts.push({ label: 'Area', value: mergedArea });
  if (mergedHeight) extraFacts.push({ label: 'Height', value: mergedHeight });
  if (inceptionYear) extraFacts.push({ label: 'Established', value: inceptionYear });

  // Nearby places (up to 5, memoized so PlaceNearbySection stays stable across 10 Hz ticks)
  const nearbyPlaces = useMemo(
    () => details?.nearby?.slice(0, 5) ?? EMPTY_NEARBY,
    [details?.nearby],
  );

  const markHeroFailed = (url: string) => {
    setFailedHeroUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const markThumbFailed = (url: string) => {
    setFailedThumbUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const isHeroLoaded = activeHero !== null && loadedHeroUrl === activeHero.url;
  const coordsText = `${formatCoordDD(inspection.lat, 'N', 'S', 2)}, ${formatCoordDD(inspection.lon, 'E', 'W', 2)}`;

  return (
    <div className="inspector-place-body">
      {/* 1. 16:9 Hero Media with 3-Tier Resilient Fallback */}
      <div
        data-testid="place-hero-media"
        className="place-hero-media"
        aria-busy={detailsLoading && !activeHero}
      >
        {activeHero ? (
          <button
            type="button"
            className="place-hero-trigger"
            onClick={(e) => onOpenLightbox(photos, activeHero.photoIndex, e.currentTarget)}
            aria-label={`Open ${placeTitle} photo gallery (${photos.length} ${photos.length === 1 ? 'photo' : 'photos'})`}
          >
            {!isHeroLoaded && <div className="place-shimmer" aria-hidden="true" />}
            <img
              key={activeHero.url}
              ref={(img) => {
                if (img && img.complete && img.naturalWidth > 0 && loadedHeroUrl !== activeHero.url) {
                  setLoadedHeroUrl(activeHero.url);
                }
              }}
              data-testid="place-hero-img"
              src={activeHero.url}
              alt={placeTitle}
              className={`place-hero-img${isHeroLoaded ? ' is-loaded' : ''}`}
              referrerPolicy="no-referrer"
              loading="eager"
              decoding="async"
              onLoad={() => setLoadedHeroUrl(activeHero.url)}
              onError={() => markHeroFailed(activeHero.url)}
            />
            <span className="place-hero-scrim" aria-hidden="true" />
            <span className="place-hero-overlay">
              <span className={`place-phase-chip is-${heroTheme}`}>
                {inspection.daylightPhase}
              </span>
              {photos.length > 0 && (
                <span className="place-photo-count mono">
                  {photos.length} {photos.length === 1 ? 'photo' : 'photos'} ⤢
                </span>
              )}
            </span>
          </button>
        ) : detailsLoading ? (
          <div className={`place-hero-loading is-theme-${heroTheme}`}>
            <div className="place-shimmer" aria-hidden="true" />
            <span className="place-hero-loading-label mono">Loading visual feed…</span>
          </div>
        ) : (
          <div
            data-testid="place-hero-fallback"
            className={`place-hero-fallback is-theme-${heroTheme}${inspection.isOcean ? ' is-ocean' : ''}`}
          >
            <svg
              className="place-hero-orbital-arc"
              viewBox="0 0 320 180"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="160" cy="238" r="165" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" />
              <circle cx="160" cy="238" r="142" stroke="currentColor" strokeOpacity="0.12" strokeWidth="1" strokeDasharray="3 4" />
              <line x1="160" y1="24" x2="160" y2="112" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1" />
              <line x1="112" y1="68" x2="208" y2="68" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1" />
              <circle cx="160" cy="68" r="4" fill="currentColor" fillOpacity="0.55" />
            </svg>
            <div className="place-fallback-top">
              <span className="place-fallback-badge mono">{formatCategoryBadge(inspection)}</span>
              <span className={`place-phase-chip is-${heroTheme}`}>{inspection.daylightPhase}</span>
            </div>
            <div className="place-fallback-bottom">
              <span className="place-fallback-coords mono">{coordsText}</span>
              <span className="place-fallback-elev mono">
                {inspection.isOcean ? 'Depth' : 'Elev'} {formatElevationM(effectiveElevationM)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 2. Horizontal Photo Gallery Thumbnail Strip */}
      {visibleThumbs.length > 0 && (
        <div
          data-testid="place-gallery"
          className="place-gallery"
          role="region"
          aria-label={`${placeTitle} photo gallery thumbnails`}
        >
          {visibleThumbs.map(({ photo, index }) => (
            <button
              key={`${photo.thumbUrl}-${index}`}
              type="button"
              data-testid="place-gallery-thumb"
              className={`place-gallery-thumb${activeHero?.photoIndex === index ? ' is-active' : ''}`}
              onClick={(e) => onOpenLightbox(photos, index, e.currentTarget)}
              aria-label={`View photo ${index + 1} of ${photos.length}${photo.caption ? `: ${photo.caption}` : ''}`}
            >
              <img
                src={photo.thumbUrl}
                alt={photo.caption ?? placeTitle}
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                onError={() => markThumbFailed(photo.thumbUrl)}
              />
            </button>
          ))}
        </div>
      )}

      {/* 3. Primary Navigation / Measurement Actions (always accessible above the fold) */}
      <div className="inspector-actions">
        <button
          id="inspector-zoom-btn"
          type="button"
          className="action-btn is-primary"
          onClick={onZoomCloser}
        >
          Fly Closer
        </button>
        <button
          id="inspector-measure-btn"
          type="button"
          className="action-btn"
          onClick={onStartMeasure}
        >
          Measure
        </button>
        <button
          id="inspector-clear-btn"
          type="button"
          className="action-btn"
          onClick={onClear}
        >
          Clear
        </button>
      </div>

      {/* 4. Live Local Wall-Clock Time & Daylight Phase */}
      <div data-testid="place-local-time" className="place-local-time">
        <div className="place-local-time-left">
          <span className="place-section-kicker mono">Local Time</span>
          <div className="place-local-time-row">
            <span className="place-local-clock mono">{localClock.timeText}</span>
            <span className="place-local-zone mono">{localClock.zoneLabel}</span>
          </div>
          <span className="place-local-date">{localClock.dateText}</span>
        </div>
        <div className="place-local-time-right">
          <span className={`place-phase-chip is-${heroTheme}`}>{inspection.daylightPhase}</span>
          <span className="place-solar-alt mono">
            Sun {inspection.solarAltitudeDeg >= 0 ? '+' : ''}
            {inspection.solarAltitudeDeg.toFixed(1)}°
          </span>
        </div>
      </div>

      {/* 5. Expandable Wikipedia / Curated Overview & Attribution */}
      <div data-testid="place-summary" className="place-summary">
        {details?.subtitle && <div className="place-subtitle">{details.subtitle}</div>}

        {detailsLoading && !displaySummary ? (
          <div className="place-summary-skeleton" aria-hidden="true">
            <span className="place-skeleton-line" />
            <span className="place-skeleton-line is-short" />
          </div>
        ) : (
          displaySummary && (
            <>
              <p
                className={`place-summary-text${canClampSummary && !summaryExpanded ? ' is-clamped' : ''}`}
              >
                {displaySummary}
              </p>
              {canClampSummary && (
                <button
                  type="button"
                  className="place-summary-toggle"
                  aria-expanded={summaryExpanded}
                  onClick={() => setSummaryExpanded((v) => !v)}
                >
                  {summaryExpanded ? 'Show less' : 'Read more'}
                </button>
              )}
            </>
          )
        )}

        {matchedLocation?.highlights && matchedLocation.highlights.length > 0 && (
          <div className="place-highlights" aria-label="Highlights">
            {matchedLocation.highlights.map((chip) => (
              <span key={chip} className="place-highlight-chip">
                {chip}
              </span>
            ))}
          </div>
        )}

        {(isUnesco || wikiUrl || commonsUrl || officialWebsite) && (
          <div className="place-attr-row">
            {isUnesco && <span className="place-unesco-badge">UNESCO World Heritage</span>}
            {wikiUrl && (
              <a
                href={wikiUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="place-attr-link"
              >
                Wikipedia ↗
              </a>
            )}
            {commonsUrl && (
              <a
                href={commonsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="place-attr-link"
              >
                Commons ↗
              </a>
            )}
            {officialWebsite && (
              <a
                href={officialWebsite}
                target="_blank"
                rel="noopener noreferrer"
                className="place-attr-link"
              >
                Official Site ↗
              </a>
            )}
          </div>
        )}
      </div>

      {/* 6. Core Coordinates, Elevation & Wikidata Quick Facts Grid */}
      <div className="metric-grid">
        <div className="metric-cell">
          <span className="metric-label">Coordinates</span>
          <span className="metric-value mono">{coordsText}</span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">
            {inspection.isOcean && (effectiveElevationM ?? 0) <= 0 ? 'Bathymetry' : 'Elevation'}
          </span>
          <span className="metric-value mono">{formatElevationM(effectiveElevationM)}</span>
        </div>
        {extraFacts.map((fact) => (
          <div key={fact.label} className="metric-cell">
            <span className="metric-label">{fact.label}</span>
            <span className="metric-value mono">{fact.value}</span>
          </div>
        ))}
      </div>

      {Math.abs(inspection.lat) >= 40 && inspection.auroraProbPct !== null && (
        <div className="place-aurora-strip mono">
          NOAA OVATION Aurora Chance: {inspection.auroraProbPct}%
        </div>
      )}

      {/* 7. Offline Country Fact Card with FlagCDN SVG + Emoji Fallback */}
      {countryProfile && (
        <PlaceCountryCard key={countryProfile.code} countryProfile={countryProfile} />
      )}

      {/* 8. Deterministic Solar Ephemeris, Climate Band & Antipode */}
      <PlaceSolarEphemerisCard
        solarEphemeris={solarEphemeris}
        effectiveTimeZone={effectiveTimeZone}
        climateBand={climateBand}
        antipode={antipode}
      />

      {/* 9. Upgraded Live Surface Weather & 3-Day Outlook */}
      <PlaceWeatherSection
        weather={weather}
        weatherLoading={weatherLoading}
        weatherUnit={weatherUnit}
        isTimeMismatched={isWeatherTimeMismatched}
        onToggleWeatherUnit={onToggleWeatherUnit}
      />

      {/* 10. Overhead Satellite Passes (SGP4 + twilight visibility) */}
      {allSatellitePasses.length > 0 && (
        <div data-testid="place-satellite-passes" className="place-passes-section">
          <div className="place-card-head">
            <span className="place-section-kicker mono">Overhead Passes · 24h</span>
            <div className="place-pass-filters" role="group" aria-label="Filter satellite passes">
              <button
                type="button"
                data-testid="pass-filter-all"
                className={`place-pass-filter-btn mono${!visiblePassesOnly ? ' is-active' : ''}`}
                aria-pressed={!visiblePassesOnly}
                onClick={() => setVisiblePassesOnly(false)}
              >
                All
              </button>
              <button
                type="button"
                data-testid="pass-filter-visible"
                className={`place-pass-filter-btn mono${visiblePassesOnly ? ' is-active' : ''}`}
                aria-pressed={visiblePassesOnly}
                onClick={() => setVisiblePassesOnly(true)}
                title="Passes you can see: a bright spacecraft, sunlit against a dark sky"
              >
                Visible ({visiblePassCount})
              </button>
            </div>
          </div>

          {displayedPasses.length > 0 ? (
            <div className="place-pass-list">
              {displayedPasses.map((pass) => {
                const isOverhead = pass.riseMs <= simulationDateMs && simulationDateMs < pass.setMs;
                const startLabel = formatPassStartTime(pass.riseMs, simulationDateMs, effectiveTimeZone);
                const countdown = formatPassCountdown(pass.riseMs, pass.setMs, simulationDateMs);
                const arc = `${degreesToCompass(pass.riseAzimuthDeg)}→${degreesToCompass(pass.setAzimuthDeg)}`;
                const badge = PASS_BADGES[pass.visibility];

                return (
                  <div
                    key={`${pass.noradId}-${pass.riseMs}`}
                    data-testid="place-pass-item"
                    data-visibility={pass.visibility}
                    className={`place-pass-row${isOverhead ? ' is-overhead' : ''}`}
                  >
                    <div className="place-pass-main">
                      <div className="place-pass-top">
                        <span
                          className="place-pass-dot"
                          style={{ backgroundColor: pass.color }}
                          aria-hidden="true"
                        />
                        <span className="place-pass-name">{pass.shortName}</span>
                        <span
                          className={`place-pass-badge mono is-${pass.visibility}`}
                          title={badge.title}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <div className="place-pass-meta mono">
                        <span>
                          {pass.isRough && '≈ '}
                          {startLabel}
                        </span>
                        {countdown && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="place-pass-countdown">{countdown}</span>
                          </>
                        )}
                      </div>
                      <div className="place-pass-arc mono">
                        {Math.round(pass.maxElevationDeg)}° {arc} · {formatPassDuration(pass.durationSec)}
                      </div>
                      {pass.visibility === 'visible' && pass.seenSpan && !pass.isRough && (
                        <div data-testid="place-pass-seen" className="place-pass-seen mono">
                          See it {formatSeenSpan(pass.seenSpan, effectiveTimeZone)}
                        </div>
                      )}
                    </div>

                    {onWatchSatellitePass && (
                      <button
                        type="button"
                        data-testid="place-pass-watch-btn"
                        className="place-pass-watch-btn mono"
                        aria-label={`Watch ${pass.shortName} pass at ${pass.isRough ? 'about ' : ''}${startLabel}`}
                        title={`Jump simulation time to ${startLabel} and watch ${pass.shortName} overhead at 60×`}
                        onClick={() => onWatchSatellitePass(pass)}
                      >
                        <svg width="9" height="9" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                          <path d="M2.5 1.5v9l8-4.5z" />
                        </svg>
                        <span>Watch</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="place-pass-empty">
              No passes you can see in the next 24h: the sky stays bright, or the spacecraft are in shadow or too faint.
            </p>
          )}
          {allSatellitePasses.some((pass) => pass.isRough) && (
            <p data-testid="place-pass-rough-note" className="place-pass-empty">
              ≈ Rough times. This far from the orbit data they can be minutes off, or up to 45 minutes after some months,
              and which passes you can see may differ.
            </p>
          )}
        </div>
      )}

      {/* 11. Clickable Nearby Notable Places */}
      {nearbyPlaces.length > 0 && (
        <PlaceNearbySection
          nearbyPlaces={nearbyPlaces}
          onSelectNearbyPlace={onSelectNearbyPlace}
        />
      )}

      {/* Nearest curated landmark readout for raw globe clicks */}
      {!matchedLocation && (
        <div className="inspector-sub mono">
          Nearest: {inspection.nearestLocation.location.name} (
          {Math.round(inspection.nearestLocation.distanceKm).toLocaleString('en-US')} km) ·{' '}
          {inspection.latDMS}, {inspection.lonDMS}
        </div>
      )}
    </div>
  );
});
