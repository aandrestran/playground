import { formatCoordDD } from '@/engine/math/geo';
import { classifyMagnitudeTier } from '@/services/planetaryEventsService';
import type {
  MeasurementEndpoint,
  MeasurementTelemetry,
  NaturalEventCategory,
  PlanetaryEventSelection,
  SatelliteTelemetry,
  SurfaceInspection,
  SurfaceWeather,
} from '@/types/terra';

interface InspectorCardProps {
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
  onClose: () => void;
  onZoomCloser: () => void;
  onToggleFollowSatellite: (noradId: number) => void;
}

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

function formatRelativeAge(timeMs: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - timeMs) / 60000));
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

export function InspectorCard({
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
  onClose,
  onZoomCloser,
  onToggleFollowSatellite,
}: InspectorCardProps) {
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
              <span className="metric-value mono">{eq.depthKm.toFixed(1)} km</span>
            </div>
            <div className="metric-cell">
              <span className="metric-label">Epicenter</span>
              <span className="metric-value mono">
                {formatCoordDD(eq.lat, 'N', 'S', 2)}, {formatCoordDD(eq.lon, 'E', 'W', 2)}
              </span>
            </div>
            <div className="metric-cell">
              <span className="metric-label">Occurred</span>
              <span className="metric-value mono">{formatRelativeAge(eq.timeMs)}</span>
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
              {formatCoordDD(selectedSatellite.lat, 'N', 'S', 2)}, {formatCoordDD(selectedSatellite.lon, 'E', 'W', 2)}
            </span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Orbit Period</span>
            <span className="metric-value mono">
              {selectedSatellite.periodMin.toFixed(1)} min ({selectedSatellite.inclinationDeg.toFixed(1)}°)
            </span>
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

  // 4. Surface Coordinate + Live Weather Card
  if (!inspection) return null;

  const title = inspection.matchedLocation
    ? inspection.matchedLocation.name
    : inspection.isOcean
      ? 'Open Ocean Surface'
      : 'Terrestrial Surface';

  const kicker = inspection.matchedLocation
    ? `${inspection.matchedLocation.country} · ${inspection.matchedLocation.category}`
    : inspection.daylightPhase;

  const elevFormatted =
    inspection.elevationM !== null
      ? `${inspection.elevationM >= 0 ? '+' : ''}${inspection.elevationM.toLocaleString()} m`
      : '—';

  const displayTemp = weather
    ? weatherUnit === 'C'
      ? `${weather.temperatureC.toFixed(1)}°C`
      : `${((weather.temperatureC * 9) / 5 + 32).toFixed(1)}°F`
    : null;

  const displayFeels = weather
    ? weatherUnit === 'C'
      ? `${Math.round(weather.apparentTempC)}°C`
      : `${Math.round((weather.apparentTempC * 9) / 5 + 32)}°F`
    : null;

  const displayWind = weather
    ? weatherUnit === 'C'
      ? `${Math.round(weather.windSpeedKmh)} km/h ${weather.windCompass}`
      : `${Math.round(weather.windSpeedKmh * 0.621371)} mph ${weather.windCompass}`
    : null;

  return (
    <section id="inspector-card" className="inspector-card glass-panel hud-interactive" aria-label="Surface coordinate inspector">
      <div className="inspector-head">
        <div>
          <div className="inspector-kicker mono">{kicker}</div>
          <h2 className="inspector-title">{title}</h2>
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

      {inspection.matchedLocation && (
        <p className="inspector-sub" style={{ margin: 0 }}>
          {inspection.matchedLocation.summary}
        </p>
      )}

      <div className="metric-grid">
        <div className="metric-cell">
          <span className="metric-label">Coordinates</span>
          <span className="metric-value mono">
            {formatCoordDD(inspection.lat, 'N', 'S', 2)}, {formatCoordDD(inspection.lon, 'E', 'W', 2)}
          </span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">{inspection.isOcean ? 'Bathymetry' : 'Elevation'}</span>
          <span className="metric-value mono">{elevFormatted}</span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">Solar Elevation</span>
          <span className="metric-value mono">
            {inspection.solarAltitudeDeg >= 0 ? '+' : ''}
            {inspection.solarAltitudeDeg.toFixed(1)}° · {inspection.daylightPhase}
          </span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">Local Solar Time</span>
          <span className="metric-value mono">{inspection.localSolarTime}</span>
        </div>
      </div>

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
            <span className={weatherUnit === 'C' ? 'is-active' : ''} aria-hidden="true">°C</span>
            <span aria-hidden="true">|</span>
            <span className={weatherUnit === 'F' ? 'is-active' : ''} aria-hidden="true">°F</span>
          </button>
        </div>

        {weatherLoading && !weather ? (
          <div className="weather-loading mono">Syncing Open-Meteo telemetry…</div>
        ) : weather ? (
          <>
            <div className="weather-primary">
              <span id="weather-temp" className="weather-temp mono">
                {displayTemp}
              </span>
              <span className="weather-cond">{weather.conditionLabel}</span>
              <span className="weather-feels mono">Feels {displayFeels}</span>
            </div>
            <div className="weather-meta mono">
              <span>Wind {displayWind}</span>
              <span>·</span>
              <span>Clouds {Math.round(weather.cloudCoverPct)}%</span>
              <span>·</span>
              <span>{Math.round(weather.pressureHpa)} hPa</span>
            </div>
          </>
        ) : (
          <div className="weather-loading mono">Live weather unavailable for this point</div>
        )}
      </div>

      {Math.abs(inspection.lat) >= 40 && inspection.auroraProbPct !== null && (
        <div className="inspector-sub mono">
          NOAA OVATION Aurora Chance: {inspection.auroraProbPct}%
        </div>
      )}

      {!inspection.matchedLocation && (
        <div className="inspector-sub mono">
          Nearest: {inspection.nearestLocation.location.name} (
          {Math.round(inspection.nearestLocation.distanceKm).toLocaleString()} km) · {inspection.latDMS},{' '}
          {inspection.lonDMS}
        </div>
      )}

      <div className="inspector-actions">
        <button id="inspector-zoom-btn" type="button" className="action-btn is-primary" onClick={onZoomCloser}>
          Fly Closer
        </button>
        <button
          id="inspector-measure-btn"
          type="button"
          className="action-btn"
          onClick={() =>
            onStartMeasureFrom({
              lat: inspection.lat,
              lon: inspection.lon,
              label:
                inspection.matchedLocation?.name ??
                (inspection.nearestLocation.distanceKm <= 65
                  ? inspection.nearestLocation.location.name
                  : undefined),
            })
          }
        >
          Measure
        </button>
        <button id="inspector-clear-btn" type="button" className="action-btn" onClick={onClose}>
          Clear
        </button>
      </div>
    </section>
  );
}
