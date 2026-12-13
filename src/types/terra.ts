export type LocationCategory = 'city' | 'landmark' | 'spaceport' | 'natural';

export interface GeoLocation {
  id: string;
  name: string;
  country: string;
  region: string;
  category: LocationCategory;
  lat: number;
  lon: number;
  elevationM: number;
  summary: string;
  cameraDistance?: number;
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
  fallbackTle: {
    line1: string;
    line2: string;
    epochIso: string;
  };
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
  landmarks: boolean;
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

export type LiveFeedStatus = 'syncing' | 'live' | 'cached';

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
