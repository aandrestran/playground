import type { OrbitRecord } from '../../api/_lib/orbitCore.js';

export type LocationCategory = 'city' | 'landmark' | 'spaceport' | 'natural' | 'region' | 'country';

export interface GeoLocation {
  id: string;
  name: string;
  country: string;
  /** ISO-3166-1 alpha-2 uppercase, e.g. 'JP', 'PE'. */
  countryCode?: string;
  region: string;
  /** State / prefecture / province. */
  admin1?: string;
  category: LocationCategory;
  lat: number;
  lon: number;
  /** Null-safe; EarthEngine falls back to the GEBCO-sampled elevation. */
  elevationM: number | null;
  summary: string;
  cameraDistance?: number;
  /** Canonical en.wikipedia title. */
  wikiTitle?: string;
  /** Optional Wikidata QID, e.g. 'Q1490'. */
  wikidataId?: string;
  /** Allowlisted https://upload.wikimedia.org thumbnail at a Wikimedia standard width step. */
  thumbnailUrl?: string;
  population?: number;
  /** IANA timezone, e.g. 'Asia/Tokyo'. */
  timezone?: string;
  aliases?: string[];
  highlights?: string[];
  source?: 'curated' | 'remote' | 'coordinates';
}

export interface PlacePhoto {
  /** 500px Wikimedia standard-step URL. */
  thumbUrl: string;
  /** 1280px (or 960/500px) Wikimedia standard-step URL. */
  fullUrl: string;
  caption?: string;
  /** Commons file title, e.g. 'File:Tokyo_Tower.jpg'. */
  title?: string;
  /** https://commons.wikimedia.org/wiki/File:... */
  commonsUrl?: string;
}

export interface NearbyPlace {
  title: string;
  description?: string;
  lat: number;
  lon: number;
  distanceKm: number;
  thumbnailUrl?: string;
  wikiTitle: string;
  countryCode?: string;
}

export interface PlaceQuickFacts {
  population?: number;
  elevationM?: number;
  areaKm2?: number;
  heightM?: number;
  /** Regex-extracted year, e.g. '1450', '447 BCE'. */
  inceptionYear?: string;
  isUnescoHeritage?: boolean;
  /** Strictly https: validated. */
  officialWebsite?: string;
}

export interface PlaceDetails {
  title: string;
  subtitle?: string;
  extract?: string;
  heroImageUrl?: string;
  thumbnailUrl?: string;
  /** Max 6 filtered photos (no SVGs/maps/flags/logos). */
  photos: PlacePhoto[];
  /** Max 5 nearby clickable landmarks. */
  nearby: NearbyPlace[];
  facts?: PlaceQuickFacts;
  countryCode?: string;
  /** Strictly https://en.wikipedia.org/... */
  wikipediaUrl?: string;
  wikiTitle?: string;
  wikidataId?: string;
  resolvedLat?: number;
  resolvedLon?: number;
  source: 'wikipedia' | 'curated';
}

export interface DailyWeatherDay {
  /** YYYY-MM-DD (location-local date). */
  date: string;
  /** WMO weather interpretation code. */
  weatherCode: number;
  tempMaxC: number;
  tempMinC: number;
  uvIndexMax: number | null;
  precipProbMax: number | null;
}

export interface SolarRiseSetInfo {
  sunriseUtcMs: number | null;
  sunsetUtcMs: number | null;
  daylightMinutes: number | null;
  solarNoonAltDeg: number;
  polarState: 'normal' | 'polar-day' | 'polar-night';
}

export interface CountryProfile {
  /** ISO-3166-1 alpha-2 uppercase. */
  code: string;
  name: string;
  capital?: string;
  region: string;
  subregion?: string;
  population?: number;
  areaKm2?: number;
  currency?: string;
  languages?: string[];
}

export type DaylightPhase =
  | 'Daylight'
  | 'Golden Hour'
  | 'Civil Twilight'
  | 'Nautical Twilight'
  | 'Astronomical Twilight'
  | 'Night';

export interface SurfaceInspection {
  lat: number;
  lon: number;
  latDMS: string;
  lonDMS: string;
  elevationM: number | null;
  isOcean: boolean;
  solarAltitudeDeg: number;
  solarAzimuthDeg: number;
  localSolarTime: string;
  daylightPhase: DaylightPhase;
  nearestLocation: {
    location: GeoLocation;
    distanceKm: number;
  };
  matchedLocation?: GeoLocation;
  /**
   * Frame this pin clear of the place card on narrow screens. A flight to the point sets
   * this, and a tap that replaces a framed point keeps it so the globe stays still.
   */
  keepClearOfCard: boolean;
  auroraProbPct: number | null;
}

export interface SatelliteDefinition {
  noradId: number;
  name: string;
  shortName: string;
  agency: string;
  regime: 'LEO' | 'SSO' | 'GEO';
  color: string;
  description: string;
  modelType: 'station' | 'telescope' | 'observatory';
  savedOrbit: OrbitRecord;
}

export interface SatelliteTelemetry {
  noradId: number;
  name: string;
  shortName: string;
  agency: string;
  regime: 'LEO' | 'SSO' | 'GEO';
  color: string;
  description: string;
  lat: number;
  lon: number;
  altitudeKm: number;
  velocityKms: number;
  periodMin: number;
  inclinationDeg: number;
  inSunlight: boolean;
  tleSource: 'live' | 'cached';
  tleEpochIso: string;
  /** The time shown is too far from the orbit record's date for this position to be more than a guess. */
  isRough: boolean;
}

export type SatellitePassVisibility = 'visible' | 'faint' | 'daylight' | 'eclipsed';

export interface SatellitePass {
  noradId: number;
  name: string;
  shortName: string;
  regime: 'LEO' | 'SSO' | 'GEO';
  color: string;
  /** Pass crosses the horizon tracking threshold rising (UTC ms). */
  riseMs: number;
  /** Maximum elevation instant (UTC ms). */
  peakMs: number;
  /** Pass drops below the horizon tracking threshold setting (UTC ms). */
  setMs: number;
  /** Peak elevation above the observer's horizon in degrees. */
  maxElevationDeg: number;
  /** Compass azimuth at rise, peak, and set (0° = N, 90° = E). */
  riseAzimuthDeg: number;
  peakAzimuthDeg: number;
  setAzimuthDeg: number;
  /** Slant range from the observer to the spacecraft at peak elevation in km. */
  peakRangeKm: number;
  /** Duration between rise and set in seconds. */
  durationSec: number;
  /**
   * Visible: at some point the spacecraft is sunlit, 10° up and in a sky past civil twilight (Sun < -6°). Faint: the
   * same, but too dim for the naked eye. Otherwise why not, at peak elevation: a bright sky or Earth's shadow.
   */
  visibility: SatellitePassVisibility;
  /** When only part of a pass meets that, the part that does (UTC ms) and the highest it gets in it. */
  seenSpan: { startMs: number; endMs: number; maxElevationDeg: number } | null;
  /** The pass is too far from the orbit record's date for its times to be more than a guess. */
  isRough: boolean;
  /** Whether the spacecraft is in sunlight at peak elevation. */
  satelliteSunlit: boolean;
  /** Observer geometric solar altitude at peak elevation in degrees. */
  observerSunAltDeg: number;
}

export type NaturalEventCategory = 'volcanoes' | 'severeStorms' | 'wildfires' | 'seaLakeIce';

export interface LiveEarthquake {
  id: string;
  mag: number;
  /** Null when USGS sent no depth. */
  depthKm: number | null;
  lat: number;
  lon: number;
  place: string;
  timeMs: number;
  tsunami: boolean;
  url: string;
}

export interface LiveNaturalEvent {
  id: string;
  category: NaturalEventCategory;
  title: string;
  lat: number;
  lon: number;
  /** The newest observation's time; null when EONET sent no usable date. */
  dateIso: string | null;
  sourceUrl: string;
}

export type PlanetaryEventSelection =
  | { kind: 'earthquake'; event: LiveEarthquake }
  | { kind: 'natural'; event: LiveNaturalEvent };

/**
 * Weather at a point, from Open-Meteo. Every value the provider did not send is null, so the
 * card can say it is unknown instead of showing a default.
 */
export interface SurfaceWeather {
  lat: number;
  lon: number;
  temperatureC: number;
  apparentTempC: number | null;
  humidityPct: number | null;
  /** WMO weather interpretation code. */
  weatherCode: number | null;
  cloudCoverPct: number | null;
  pressureHpa: number | null;
  windSpeedKmh: number;
  windDirectionDeg: number | null;
  observedTimeUtc: string | null;
  /** IANA timezone resolved by Open-Meteo, e.g. 'Asia/Tokyo'. */
  timezone: string | null;
  timezoneAbbreviation: string | null;
  utcOffsetSeconds: number | null;
  isDay: boolean | null;
  /** Original local date and extremes for today, even if the outlook skips a day. */
  forecastDateLocal: string | null;
  dailyHighC: number | null;
  dailyLowC: number | null;
  /** Location-local wall-clock ISO without offset, e.g. '2026-12-14T06:41'. */
  sunriseLocal: string | null;
  sunsetLocal: string | null;
  dailyForecast: DailyWeatherDay[];
}

/** `GET /api/place-search?q=` 200 body. */
export interface PlaceSearchResponse {
  query: string;
  results: GeoLocation[];
  /** When the route put this answer together. Null when a response came without one. */
  fetchedAtIso: string | null;
  partial?: boolean;
}

/** `GET /api/place-details?...` 200 body. `details: null` = nothing notable nearby. */
export interface PlaceDetailsResponse {
  details: PlaceDetails | null;
  /** When the route put this answer together. Null when a response came without one. */
  fetchedAtIso: string | null;
  partial?: boolean;
}

export interface MeasurementEndpoint {
  lat: number;
  lon: number;
  label?: string;
  /** The place's own height, where its card gives one. The map averages about 20 km. */
  elevationM?: number;
}

export interface ElevationProfileSample {
  /** Normalized progress along the great-circle arc in [0, 1]. */
  t: number;
  /** Cumulative surface distance from point A in km. */
  distanceKm: number;
  lat: number;
  lon: number;
  /** Signed elevation relative to sea level in meters (positive above sea level, negative below). */
  elevationM: number;
  isOcean: boolean;
}

export interface ElevationProfile {
  samples: ElevationProfileSample[];
  maxElevationSample: ElevationProfileSample;
  minElevationSample: ElevationProfileSample;
  landPct: number;
  oceanPct: number;
  crossesCoast: boolean;
}

export interface MeasurementTelemetry {
  start: MeasurementEndpoint;
  end: MeasurementEndpoint | null;
  distanceKm: number | null;
  distanceMi: number | null;
  distanceNm: number | null;
  initialBearingDeg: number | null;
  bearingCompass: string | null;
  jetFlightHours: number | null;
  issTransitMin: number | null;
  elevationProfile: ElevationProfile | null;
}

export interface LayerSettings {
  atmosphere: boolean;
  clouds: boolean;
  liveClouds: boolean;
  cloudShadows: boolean;
  cityLights: boolean;
  auroras: boolean;
  liveAurora: boolean;
  terrainRelief: boolean;
  displacementScale: number;
  countryBorders: boolean;
  graticule: boolean;
  landmarks: boolean;
  earthquakes: boolean;
  naturalEvents: boolean;
  wildfires: boolean;
  satellites: boolean;
  moon: boolean;
  trueMoonScale: boolean;
  eclipticTilt: boolean;
}

export type CameraPresetId =
  | 'orbital'
  | 'terminator'
  | 'iss'
  | 'aurora'
  | 'himalayas'
  | 'earth-moon';

/** A feed backed by bundled data: when a sync fails, the bundled copy is shown ('cached'). */
export type LiveFeedStatus = 'syncing' | 'live' | 'cached';

/**
 * A live event feed (USGS earthquakes, NASA EONET events). There is no bundled copy: after a failed
 * sync the feed keeps the copy from its last successful sync ('cached'), or has nothing ('unavailable').
 * Only a feed that has loaded has items, so nothing can count a feed that never answered.
 */
export type EventFeed<T> =
  | { readonly status: 'syncing' | 'unavailable' }
  | { readonly status: 'live' | 'cached'; readonly items: readonly T[] };

export type EventFeedStatus = EventFeed<unknown>['status'];

export interface TelemetrySnapshot {
  simulationDateMs: number;
  isLiveUtc: boolean;
  isPlaying: boolean;
  timeScale: number;
  subsolarLat: number;
  subsolarLon: number;
  sunDeclinationDeg: number;
  moonPhaseFraction: number;
  moonPhaseName: string;
  moonDistanceKm: number;
  cameraAltitudeKm: number;
  fps: number;
  maxTextureSize: number;
  satellites: SatelliteTelemetry[];
  selectedSatelliteId: number | null;
  followingSatelliteId: number | null;
  inspection: SurfaceInspection | null;
  selectedEvent: PlanetaryEventSelection | null;
  earthquakes: EventFeed<LiveEarthquake>;
  naturalEvents: EventFeed<LiveNaturalEvent>;
  measurement: MeasurementTelemetry | null;
  isMeasuring: boolean;
  tleSyncStatus: LiveFeedStatus;
  cloudSyncStatus: LiveFeedStatus;
  cloudSourceLabel: string;
  auroraSyncStatus: LiveFeedStatus;
  kpIndex: number | null;
  geomagneticScale: string;
  auroraMaxProb: number | null;
  auroraObservationIso: string | null;
}

export interface LoadProgress {
  loaded: number;
  total: number;
  percent: number;
  currentAsset: string;
  ready: boolean;
  error?: string;
}
