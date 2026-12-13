import { formatCoordDD } from '@/engine/math/geo';
import type { SatelliteTelemetry, SurfaceInspection } from '@/types/terra';

interface InspectorCardProps {
  inspection: SurfaceInspection | null;
  selectedSatellite: SatelliteTelemetry | null;
  isFollowingSatellite: boolean;
  onClose: () => void;
  onZoomCloser: () => void;
  onToggleFollowSatellite: (noradId: number) => void;
}

export function InspectorCard({
  inspection,
  selectedSatellite,
  isFollowingSatellite,
  onClose,
  onZoomCloser,
  onToggleFollowSatellite,
}: InspectorCardProps) {
  if (!inspection && !selectedSatellite) return null;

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
        <button id="inspector-clear-btn" type="button" className="action-btn" onClick={onClose}>
          Clear Pin
        </button>
      </div>
    </section>
  );
}
