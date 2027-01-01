import { memo, useCallback, type ReactNode } from 'react';
import { getCountryByCode } from '@/data/countries';
import { formatCoordDD } from '@/engine/math/geo';
import { classifyMagnitudeTier } from '@/services/planetaryEventsService';
import '@/styles/place.css';
import type { SatellitePassSource } from '@/engine/satellitePasses';
import { computeSatelliteFootprint } from '@/engine/satelliteFootprint';
import type {
  MeasurementEndpoint,
  MeasurementTelemetry,
  NaturalEventCategory,
  NearbyPlace,
  PlaceDetails,
  PlacePhoto,
  PlanetaryEventSelection,
  SatellitePass,
  SatelliteTelemetry,
  SurfaceInspection,
  SurfaceWeather,
} from '@/types/terra';
import { ElevationProfileChart } from '@/ui/ElevationProfileChart';
import { PlaceDetailsPanel } from '@/ui/place/PlaceDetailsPanel';
import { formatDepthKm } from '@/ui/place/placeFormatters';
import { BookmarkIcon } from '@/ui/explore/ExplorePanel';
import { useWallClockTick } from '@/ui/useWallClockTick';

interface InspectorCardProps {
  bookmark?: { saved: boolean; onToggle: () => void };
  inspection: SurfaceInspection | null;
  selectedSatellite: SatelliteTelemetry | null;
  selectedEvent: PlanetaryEventSelection | null;
  measurement: MeasurementTelemetry | null;
  isMeasuring: boolean;
  isFollowingSatellite: boolean;
  weather: SurfaceWeather | null;
  weatherLoading: boolean;
  weatherUnit: 'C' | 'F';
  onToggleWeatherUnit: () => void;
  onStartMeasureFrom: (endpoint: MeasurementEndpoint) => void;
  onClearMeasurement: () => void;
  onRestartMeasurement: () => void;
  onScrubMeasurement?: (fraction: number | null) => void;
  onClose: () => void;
  onZoomCloser: () => void;
  onToggleFollowSatellite: (noradId: number) => void;
  /** Keyed place details state for the active surface inspection. */
  placeSelectionKey?: string | null;
  placeDetails?: PlaceDetails | null;
  placeDetailsLoading?: boolean;
  simulationDateMs?: number;
  isLiveUtc?: boolean;
  satellitePassSources?: readonly SatellitePassSource[];
  onWatchSatellitePass?: (pass: SatellitePass) => void;
  onOpenLightbox?: (photos: PlacePhoto[], index: number, openerEl: HTMLElement | null) => void;
  onSelectNearbyPlace?: (place: NearbyPlace) => void;
  /**
   * Optional custom section rendered in the surface inspector if supplied by caller.
   */
  placeBody?: ReactNode;
}

const NOOP_LIGHTBOX = () => {};
const NOOP_NEARBY = () => {};

const NATURAL_CATEGORY_LABEL: Record<NaturalEventCategory, string> = {
  volcanoes: 'Active Volcano',
  severeStorms: 'Severe Storm',
  wildfires: 'Active Wildfire',
  seaLakeIce: 'Sea & Lake Ice',
};

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatEndpointLabel(ep: MeasurementEndpoint): string {
  if (ep.label) return ep.label;
  return `${formatCoordDD(ep.lat, 'N', 'S', 1)}, ${formatCoordDD(ep.lon, 'E', 'W', 1)}`;
}

function formatRelativeAge(timeMs: number, nowMs = Date.now()): string {
  const diffMin = Math.max(0, Math.round((nowMs - timeMs) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hrs < 24) return mins > 0 ? `${hrs}h ${mins}m ago` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h ago`;
}

function formatFlightDuration(hours: number): string {
  const minsFloat = hours * 60;
  if (minsFloat < 0.5) return '<1m';
  const totalMin = Math.round(minsFloat);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

function formatIsoToUtcShort(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Active';
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export const InspectorCard = memo(function InspectorCard({
  inspection,
  selectedSatellite,
  selectedEvent,
  measurement,
  isMeasuring,
  isFollowingSatellite,
  weather,
  weatherLoading,
  weatherUnit,
  onToggleWeatherUnit,
  onStartMeasureFrom,
  onClearMeasurement,
  onRestartMeasurement,
  onScrubMeasurement,
  onClose,
  onZoomCloser,
  onToggleFollowSatellite,
  placeSelectionKey = null,
  placeDetails = null,
  placeDetailsLoading = false,
  simulationDateMs,
  isLiveUtc = true,
  satellitePassSources,
  onWatchSatellitePass,
  onOpenLightbox,
  onSelectNearbyPlace,
  bookmark,
  placeBody,
}: InspectorCardProps) {
  const inspLat = inspection?.lat;
  const inspLon = inspection?.lon;
  const inspMatchedName = inspection?.matchedLocation?.name;
  const placeTitle = placeDetails?.title;
  const nearestDistKm = inspection?.nearestLocation.distanceKm;
  const nearestLocName = inspection?.nearestLocation.location.name;
  const knownElevationM = inspection?.matchedLocation?.elevationM ?? placeDetails?.facts?.elevationM;

  const handleStartMeasure = useCallback(() => {
    if (inspLat === undefined || inspLon === undefined) return;
    onStartMeasureFrom({
      lat: inspLat,
      lon: inspLon,
      label:
        inspMatchedName ??
        placeTitle ??
        (nearestDistKm !== undefined && nearestDistKm <= 65 ? `Near ${nearestLocName}` : undefined),
      elevationM: knownElevationM,
    });
  }, [inspLat, inspLon, inspMatchedName, placeTitle, nearestDistKm, nearestLocName, knownElevationM, onStartMeasureFrom]);

  const nowMs = useWallClockTick(
    !measurement && !isMeasuring && selectedEvent?.kind === 'earthquake',
  );

  // 1. 3D Great-Circle Measurement Telemetry Card
  if (measurement || isMeasuring) {
    return (
      <section
        id="inspector-card"
        className="inspector-card glass-panel hud-interactive"
        aria-label="3D great-circle measurement"
      >
        <div className="inspector-head">
          <div>
            <div className="inspector-kicker is-sat mono">3D GEODESIC ARC · GREAT CIRCLE</div>
            <h2 className="inspector-title">
              {measurement?.end
                ? `${formatEndpointLabel(measurement.start)} → ${formatEndpointLabel(measurement.end)}`
                : measurement
                  ? `From ${formatEndpointLabel(measurement.start)}`
                  : 'Measure 3D Distance'}
            </h2>
          </div>
          <button
            id="inspector-close-btn"
            type="button"
            className="inspector-close"
            onClick={onClearMeasurement}
            aria-label="Close measurement"
          >
            ✕
          </button>
        </div>

        {!measurement && (
          <p className="inspector-sub" style={{ margin: 0 }}>
            Click any point on Earth (or a landmark/event) to drop Point A. Tip: hold{' '}
            <span className="mono">Shift + Click</span> anytime for quick distance arcs.
          </p>
        )}

        {measurement && !measurement.end && (
          <p className="inspector-sub" style={{ margin: 0 }}>
            Point A locked at{' '}
            <span className="mono">
              {formatCoordDD(measurement.start.lat, 'N', 'S', 2)},{' '}
              {formatCoordDD(measurement.start.lon, 'E', 'W', 2)}
            </span>
            . Click any second point on the globe to compute the great-circle flight arc.
          </p>
        )}

        {measurement?.end &&
          measurement.distanceKm !== null &&
          measurement.distanceMi !== null &&
          measurement.distanceNm !== null &&
          measurement.initialBearingDeg !== null &&
          measurement.jetFlightHours !== null &&
          measurement.issTransitMin !== null && (
            <>
              <div className="metric-grid">
                <div className="metric-cell">
                  <span className="metric-label">Surface Distance</span>
                  <span id="measure-distance-km" className="metric-value mono">
                    {Math.round(measurement.distanceKm).toLocaleString()} km
                  </span>
                  <span className="metric-sub mono">
                    {Math.round(measurement.distanceMi).toLocaleString()} mi ·{' '}
                    {Math.round(measurement.distanceNm).toLocaleString()} nm
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="metric-label">Initial Bearing</span>
                  <span className="metric-value mono">
                    {Math.round(measurement.initialBearingDeg) % 360}° {measurement.bearingCompass}
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="metric-label">Jet Flight (880 km/h)</span>
                  <span className="metric-value mono">
                    {formatFlightDuration(measurement.jetFlightHours)}
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="metric-label">ISS Ground Track (7.19 km/s)</span>
                  <span className="metric-value mono">
                    {measurement.issTransitMin * 60 < 0.5
                      ? '<1 sec'
                      : measurement.issTransitMin < 1
                        ? `${Math.round(measurement.issTransitMin * 60)} sec`
                        : `${measurement.issTransitMin.toFixed(1)} min`}
                  </span>
                </div>
              </div>

              {measurement.elevationProfile && (
                <ElevationProfileChart
                  profile={measurement.elevationProfile}
                  onHoverFraction={onScrubMeasurement}
                />
              )}
            </>
          )}

        <div className="inspector-actions">
          {measurement?.end && (
            <button
              id="measure-new-btn"
              type="button"
              className="action-btn is-primary"
              onClick={onRestartMeasurement}
            >
              New Arc
            </button>
          )}
          <button
            id="measure-clear-btn"
            type="button"
            className="action-btn"
            onClick={onClearMeasurement}
          >
            {measurement ? 'Clear Arc' : 'Cancel'}
          </button>
        </div>
      </section>
    );
  }

  // 2. Live Planetary Event Card (USGS Earthquake or NASA EONET Natural Event)
  if (selectedEvent) {
    if (selectedEvent.kind === 'earthquake') {
      const eq = selectedEvent.event;
      const tier = classifyMagnitudeTier(eq.mag);
      const tierLabel = tier === 'strong' ? 'Strong' : tier === 'moderate' ? 'Moderate' : 'Minor';
      const utcTime = new Date(eq.timeMs).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
      const safeUrl = isSafeHttpsUrl(eq.url) ? eq.url : null;

      return (
        <section
          id="inspector-card"
          className="inspector-card glass-panel hud-interactive"
          aria-label="Live earthquake telemetry inspector"
        >
          <div className="inspector-head">
            <div>
              <div className={`inspector-kicker mono is-quake-${tier}`}>
                USGS EARTHQUAKE · M{eq.mag.toFixed(1)} · {tierLabel}
                {eq.tsunami ? ' · TSUNAMI INFO' : ''}
              </div>
              <h2 className="inspector-title">{eq.place}</h2>
            </div>
            <button
              id="inspector-close-btn"
              type="button"
              className="inspector-close"
              onClick={onClose}
              aria-label="Close inspector"
            >
              ✕
            </button>
          </div>

          <div className="metric-grid">
            <div className="metric-cell">
              <span className="metric-label">Magnitude</span>
              <span className="metric-value mono">M {eq.mag.toFixed(1)}</span>
            </div>
            <div className="metric-cell">
              <span className="metric-label">Focal Depth</span>
              <span className="metric-value mono">{formatDepthKm(eq.depthKm, 1)}</span>
            </div>
            <div className="metric-cell">
              <span className="metric-label">Epicenter</span>
              <span className="metric-value mono">
                {formatCoordDD(eq.lat, 'N', 'S', 2)}, {formatCoordDD(eq.lon, 'E', 'W', 2)}
              </span>
            </div>
            <div className="metric-cell">
              <span className="metric-label">Occurred</span>
              <span className="metric-value mono">{formatRelativeAge(eq.timeMs, nowMs)}</span>
              <span className="metric-sub mono">{utcTime}</span>
            </div>
          </div>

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
              onClick={() =>
                onStartMeasureFrom({
                  lat: eq.lat,
                  lon: eq.lon,
                  label: `M${eq.mag.toFixed(1)} ${eq.place}`,
                })
              }
            >
              Measure
            </button>
            {safeUrl && (
              <a
                className="action-btn action-link"
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                USGS ↗
              </a>
            )}
          </div>
        </section>
      );
    }

    const ev = selectedEvent.event;
    const catLabel = NATURAL_CATEGORY_LABEL[ev.category];
    const safeUrl = isSafeHttpsUrl(ev.sourceUrl) ? ev.sourceUrl : null;
    const dateShort = ev.dateIso ? formatIsoToUtcShort(ev.dateIso) : 'Active';

    return (
      <section
        id="inspector-card"
        className="inspector-card glass-panel hud-interactive"
        aria-label="Live natural event inspector"
      >
        <div className="inspector-head">
          <div>
            <div className={`inspector-kicker mono is-event-${ev.category}`}>
              NASA EONET · {catLabel}
            </div>
            <h2 className="inspector-title">{ev.title}</h2>
          </div>
          <button
            id="inspector-close-btn"
            type="button"
            className="inspector-close"
            onClick={onClose}
            aria-label="Close inspector"
          >
            ✕
          </button>
        </div>

        <div className="metric-grid">
          <div className="metric-cell">
            <span className="metric-label">Coordinates</span>
            <span className="metric-value mono">
              {formatCoordDD(ev.lat, 'N', 'S', 2)}, {formatCoordDD(ev.lon, 'E', 'W', 2)}
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Latest Report</span>
            <span className="metric-value mono">{dateShort}</span>
          </div>
        </div>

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
            onClick={() => onStartMeasureFrom({ lat: ev.lat, lon: ev.lon, label: ev.title })}
          >
            Measure
          </button>
          {safeUrl && (
            <a
              className="action-btn action-link"
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Source ↗
            </a>
          )}
        </div>
      </section>
    );
  }

  // 3. Satellite Telemetry Card
  if (selectedSatellite) {
    const footprint = computeSatelliteFootprint(selectedSatellite.altitudeKm);
    const coordDecimals = selectedSatellite.isRough ? 0 : 2;
    return (
      <section id="inspector-card" className="inspector-card glass-panel hud-interactive" aria-label="Satellite telemetry inspector">
        <div className="inspector-head">
          <div>
            <div className="inspector-kicker is-sat mono">
              NORAD {selectedSatellite.noradId} · {selectedSatellite.regime} · {selectedSatellite.inSunlight ? 'SUNLIT' : 'ECLIPSE'}
            </div>
            <h2 className="inspector-title">{selectedSatellite.name}</h2>
          </div>
          <button
            id="inspector-close-btn"
            type="button"
            className="inspector-close"
            onClick={onClose}
            aria-label="Close inspector"
          >
            ✕
          </button>
        </div>

        <p className="inspector-sub" style={{ margin: 0 }}>
          {selectedSatellite.description}
        </p>

        <div className="metric-grid">
          <div className="metric-cell">
            <span className="metric-label">Altitude</span>
            <span className="metric-value mono">{selectedSatellite.altitudeKm.toFixed(1)} km</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Orbital Speed</span>
            <span className="metric-value mono">{selectedSatellite.velocityKms.toFixed(2)} km/s</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Sub-Satellite</span>
            <span className="metric-value mono">
              {selectedSatellite.isRough && '≈ '}
              {formatCoordDD(selectedSatellite.lat, 'N', 'S', coordDecimals)},{' '}
              {formatCoordDD(selectedSatellite.lon, 'E', 'W', coordDecimals)}
            </span>
            {selectedSatellite.isRough && (
              <span id="satellite-rough-note" className="metric-sub mono">
                Only a guess: orbit data from {selectedSatellite.tleEpochIso.slice(0, 10)}
              </span>
            )}
          </div>
          <div className="metric-cell">
            <span className="metric-label">Orbit Period</span>
            <span className="metric-value mono">
              {selectedSatellite.periodMin.toFixed(1)} min ({selectedSatellite.inclinationDeg.toFixed(1)}°)
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Horizon Footprint</span>
            <span id="satellite-footprint-radius" className="metric-value mono">
              {Math.round(footprint.horizonRadiusKm).toLocaleString('en-US')} km
            </span>
            <span className="metric-sub mono">
              10° pass · {Math.round(footprint.passRadiusKm).toLocaleString('en-US')} km
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Earth Coverage</span>
            <span id="satellite-earth-coverage" className="metric-value mono">
              {footprint.earthCoveragePct.toFixed(1)}% of globe
            </span>
            <span className="metric-sub mono">0° radio horizon</span>
          </div>
        </div>

        <div className="inspector-actions">
          <button
            id="follow-satellite-btn"
            type="button"
            className={`action-btn${isFollowingSatellite ? ' is-primary' : ''}`}
            onClick={() => onToggleFollowSatellite(selectedSatellite.noradId)}
          >
            {isFollowingSatellite ? 'Following Orbit (Stop)' : 'Follow Spacecraft'}
          </button>
        </div>
      </section>
    );
  }

  // 4. Surface Coordinate + Rich Place Details & Live Weather Card
  if (!inspection) return null;

  const title = inspection.matchedLocation
    ? inspection.matchedLocation.name
    : placeDetails?.title
      ? placeDetails.title
      : inspection.isOcean
        ? 'Open Ocean Surface'
        : 'Terrestrial Surface';

  const resolvedCountry =
    inspection.matchedLocation?.country ||
    getCountryByCode(inspection.matchedLocation?.countryCode ?? placeDetails?.countryCode)?.name ||
    '';

  const kicker = inspection.matchedLocation
    ? inspection.matchedLocation.source === 'coordinates'
      ? [inspection.isOcean ? 'Open Ocean' : 'Coordinates', inspection.daylightPhase]
          .filter(Boolean)
          .join(' · ')
      : [resolvedCountry || inspection.matchedLocation.region, inspection.matchedLocation.category]
          .filter(Boolean)
          .join(' · ')
    : placeDetails
      ? [resolvedCountry, inspection.daylightPhase].filter(Boolean).join(' · ')
      : inspection.daylightPhase;

  return (
    <section
      key={placeSelectionKey ?? 'surface'}
      id="inspector-card"
      className="inspector-card is-place-inspector glass-panel hud-interactive"
      aria-label="Surface coordinate inspector"
    >
      <div className="inspector-head">
        <div style={{ minWidth: 0 }}>
          <div className="inspector-kicker mono">{kicker}</div>
          <h2 id="inspector-place-title" className="inspector-title">{title}</h2>
        </div>
        <div className="place-header-actions">
          {bookmark && (
            <button id="bookmark-place-btn" type="button" className="bookmark-btn"
              aria-pressed={bookmark.saved} aria-label="Save place"
              title={bookmark.saved ? 'Remove from saved places' : 'Save place'}
              onClick={bookmark.onToggle}>
              <BookmarkIcon filled={bookmark.saved} />
            </button>
          )}
          <button id="inspector-close-btn" type="button" className="inspector-close"
            onClick={onClose} aria-label="Close inspector">✕</button>
        </div>
      </div>

      {placeBody && <div className="inspector-place-body">{placeBody}</div>}

      <PlaceDetailsPanel
        inspection={inspection}
        details={placeDetails}
        detailsLoading={placeDetailsLoading}
        weather={weather}
        weatherLoading={weatherLoading}
        weatherUnit={weatherUnit}
        simulationDateMs={simulationDateMs ?? Date.now()}
        isLiveUtc={isLiveUtc}
        satellitePassSources={satellitePassSources}
        onWatchSatellitePass={onWatchSatellitePass}
        onToggleWeatherUnit={onToggleWeatherUnit}
        onZoomCloser={onZoomCloser}
        onStartMeasure={handleStartMeasure}
        onClear={onClose}
        onOpenLightbox={onOpenLightbox ?? NOOP_LIGHTBOX}
        onSelectNearbyPlace={onSelectNearbyPlace ?? NOOP_NEARBY}
      />
    </section>
  );
});
