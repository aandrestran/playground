import { useState } from 'react';
import { formatCoordDD } from '@/engine/math/geo';
import type { LayerSettings, SatelliteTelemetry, TelemetrySnapshot } from '@/types/terra';

interface ControlDrawerProps {
  layers: LayerSettings;
  telemetry: TelemetrySnapshot;
  onUpdateLayers: (patch: Partial<LayerSettings>) => void;
  onSelectSatellite: (noradId: number, follow?: boolean) => void;
}

type DrawerTab = 'layers' | 'satellites' | 'telemetry';

interface SwitchRowProps {
  id: string;
  label: string;
  sublabel: string;
  checked: boolean;
  onToggle: () => void;
  nested?: boolean;
  badge?: {
    text: string;
    isLive?: boolean;
  };
}

function SwitchRow({ id, label, sublabel, checked, onToggle, nested, badge }: SwitchRowProps) {
  return (
    <div className={`toggle-row${nested ? ' is-nested' : ''}`}>
      <div className="toggle-text">
        <span className="toggle-title-row">
          <span className="toggle-title">{label}</span>
          {badge && (
            <span className={`status-badge status-badge-xs mono${badge.isLive ? ' is-live' : ''}`}>
              {badge.text}
            </span>
          )}
        </span>
        <span className="toggle-sub">{sublabel}</span>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`switch-btn${checked ? ' is-on' : ''}`}
        onClick={onToggle}
      />
    </div>
  );
}

export function ControlDrawer({
  layers,
  telemetry,
  onUpdateLayers,
  onSelectSatellite,
}: ControlDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('layers');

  const toggle = (key: keyof LayerSettings) => {
    onUpdateLayers({ [key]: !layers[key] } as Partial<LayerSettings>);
  };

  const cloudBadge = !layers.liveClouds
    ? { text: '8K NASA', isLive: false }
    : telemetry.cloudSyncStatus === 'live'
      ? { text: 'LIVE', isLive: true }
      : telemetry.cloudSyncStatus === 'syncing'
        ? { text: 'SYNCING', isLive: false }
        : { text: '8K FALLBACK', isLive: false };

  const auroraBadge = !layers.liveAurora
    ? { text: 'PROCEDURAL', isLive: false }
    : telemetry.auroraSyncStatus === 'live'
      ? { text: 'LIVE', isLive: true }
      : telemetry.auroraSyncStatus === 'syncing'
        ? { text: 'SYNCING', isLive: false }
        : { text: 'FALLBACK', isLive: false };

  const liveAuroraSub =
    layers.liveAurora && telemetry.auroraSyncStatus === 'live'
      ? `Kp ${telemetry.kpIndex !== null ? telemetry.kpIndex.toFixed(2) : '—'} · ${telemetry.geomagneticScale} · Peak ${telemetry.auroraMaxProb ?? 0}%`
      : 'NOAA SWPC 5-min oval & Planetary Kp index';

  const liveCloudSub =
    layers.liveClouds && telemetry.cloudSyncStatus === 'live'
      ? `${telemetry.cloudSourceLabel} · real-time weather`
      : 'EUMETSAT 3h global feed vs 8K NASA mosaic';

  return (
    <aside id="control-drawer" className="control-drawer glass-panel hud-interactive" aria-label="Simulation controls">
      <div className="drawer-tabs" role="tablist">
        <button
          id="tab-layers"
          type="button"
          role="tab"
          aria-selected={tab === 'layers'}
          className={`drawer-tab${tab === 'layers' ? ' is-active' : ''}`}
          onClick={() => setTab('layers')}
        >
          Layers
        </button>
        <button
          id="tab-satellites"
          type="button"
          role="tab"
          aria-selected={tab === 'satellites'}
          className={`drawer-tab${tab === 'satellites' ? ' is-active' : ''}`}
          onClick={() => setTab('satellites')}
        >
          Satellites ({telemetry.satellites.length})
        </button>
        <button
          id="tab-telemetry"
          type="button"
          role="tab"
          aria-selected={tab === 'telemetry'}
          className={`drawer-tab${tab === 'telemetry' ? ' is-active' : ''}`}
          onClick={() => setTab('telemetry')}
        >
          Telemetry
        </button>
      </div>

      <div className="drawer-body">
        {tab === 'layers' && (
          <>
            <span className="section-label">Atmosphere &amp; Surface</span>
            <SwitchRow
              id="toggle-atmosphere"
              label="Rayleigh / Mie Atmosphere"
              sublabel="Horizon glow & sunset terminator scattering"
              checked={layers.atmosphere}
              onToggle={() => toggle('atmosphere')}
            />
            <SwitchRow
              id="toggle-clouds"
              label="Global Cloud Deck"
              sublabel={layers.liveClouds && telemetry.cloudSyncStatus === 'live' ? 'Live EUMETSAT weather satellite imagery' : '8K drifting weather systems'}
              checked={layers.clouds}
              onToggle={() => toggle('clouds')}
            />
            {layers.clouds && (
              <SwitchRow
                id="toggle-live-clouds"
                label="Live Satellite Clouds"
                sublabel={liveCloudSub}
                checked={layers.liveClouds}
                onToggle={() => toggle('liveClouds')}
                nested
                badge={cloudBadge}
              />
            )}
            <SwitchRow
              id="toggle-cloud-shadows"
              label="Projected Cloud Shadows"
              sublabel="Real-time solar shadow raycast onto surface"
              checked={layers.cloudShadows}
              onToggle={() => toggle('cloudShadows')}
            />
            <SwitchRow
              id="toggle-city-lights"
              label="Black Marble City Lights"
              sublabel="HDR night-side urban illumination"
              checked={layers.cityLights}
              onToggle={() => toggle('cityLights')}
            />
            <SwitchRow
              id="toggle-auroras"
              label="Geomagnetic Polar Auroras"
              sublabel="Volumetric night-side auroral curtains"
              checked={layers.auroras}
              onToggle={() => toggle('auroras')}
            />
            {layers.auroras && (
              <SwitchRow
                id="toggle-live-aurora"
                label="Live NOAA OVATION"
                sublabel={liveAuroraSub}
                checked={layers.liveAurora}
                onToggle={() => toggle('liveAurora')}
                nested
                badge={auroraBadge}
              />
            )}
            <SwitchRow
              id="toggle-terrain"
              label="3D Elevation Relief"
              sublabel="GEBCO vertex displacement & mountain normals"
              checked={layers.terrainRelief}
              onToggle={() => toggle('terrainRelief')}
            />

            {layers.terrainRelief && (
              <label className="slider-group" style={{ paddingBottom: 4 }}>
                <span className="slider-meta">
                  <span>Elevation Exaggeration</span>
                  <span className="mono">{(layers.displacementScale / 0.018).toFixed(1)}×</span>
                </span>
                <input
                  id="slider-displacement"
                  type="range"
                  className="terra-range"
                  min={0.004}
                  max={0.048}
                  step={0.002}
                  value={layers.displacementScale}
                  onChange={(e) => onUpdateLayers({ displacementScale: Number(e.target.value) })}
                />
              </label>
            )}

            <span className="section-label">Space &amp; Overlays</span>
            <SwitchRow
              id="toggle-satellites"
              label="Orbital Satellites"
              sublabel="Live SGP4 trajectories (ISS, Hubble, NOAA…)"
              checked={layers.satellites}
              onToggle={() => toggle('satellites')}
            />
            <SwitchRow
              id="toggle-landmarks"
              label="Global Landmark Beacons"
              sublabel="Cities, natural wonders & spaceports"
              checked={layers.landmarks}
              onToggle={() => toggle('landmarks')}
            />
            <SwitchRow
              id="toggle-moon"
              label="Lunar Companion"
              sublabel="Real-time phase & NASA LRO crater relief"
              checked={layers.moon}
              onToggle={() => toggle('moon')}
            />
            <SwitchRow
              id="toggle-true-moon"
              label="True Moon Distance (60.3 R⊕)"
              sublabel="Switch between orbital showcase & physical scale"
              checked={layers.trueMoonScale}
              onToggle={() => toggle('trueMoonScale')}
            />
            <SwitchRow
              id="toggle-ecliptic-tilt"
              label="23.44° Axial Obliquity"
              sublabel="Tilt Earth’s axis relative to the ecliptic plane"
              checked={layers.eclipticTilt}
              onToggle={() => toggle('eclipticTilt')}
            />
          </>
        )}

        {tab === 'satellites' && (
          <>
            <div className="sat-status-bar">
              <span>SGP4 Orbital Propagator</span>
              <span className={`status-badge mono${telemetry.tleSyncStatus === 'live' ? ' is-live' : ''}`}>
                {telemetry.tleSyncStatus === 'live'
                  ? 'TLE LIVE'
                  : telemetry.tleSyncStatus === 'syncing'
                    ? 'SYNCING'
                    : 'TLE CACHED'}
              </span>
            </div>

            <div className="sat-list">
              {telemetry.satellites.map((sat: SatelliteTelemetry) => {
                const isSelected = telemetry.selectedSatelliteId === sat.noradId;
                return (
                  <button
                    key={sat.noradId}
                    id={`sat-item-${sat.noradId}`}
                    type="button"
                    className={`sat-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => onSelectSatellite(sat.noradId, false)}
                  >
                    <div className="sat-row-head">
                      <span className="sat-name-wrap">
                        <span className="sat-dot" style={{ background: sat.color }} />
                        <span>{sat.shortName}</span>
                      </span>
                      <span className="sat-regime mono">
                        {sat.regime} · {sat.inSunlight ? 'SUNLIT' : 'ECLIPSE'}
                      </span>
                    </div>
                    <div className="sat-row-metrics mono">
                      <span>{Math.round(sat.altitudeKm).toLocaleString()} km</span>
                      <span>{sat.velocityKms.toFixed(2)} km/s</span>
                      <span>
                        {formatCoordDD(sat.lat, 'N', 'S', 0)}, {formatCoordDD(sat.lon, 'E', 'W', 0)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {tab === 'telemetry' && (
          <>
            <span className="section-label">Live Feeds &amp; Space Weather</span>
            <div className="metric-grid">
              <div className="metric-cell">
                <span className="metric-label">Planetary Kp</span>
                <span id="telemetry-kp" className="metric-value mono">
                  {telemetry.kpIndex !== null
                    ? `Kp ${telemetry.kpIndex.toFixed(2)} · ${telemetry.geomagneticScale}`
                    : telemetry.geomagneticScale}
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Aurora Peak</span>
                <span id="telemetry-aurora" className="metric-value mono">
                  {telemetry.auroraMaxProb !== null
                    ? `${telemetry.auroraMaxProb}% · OVATION`
                    : telemetry.auroraSyncStatus === 'syncing'
                      ? 'Syncing…'
                      : 'Procedural'}
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Cloud Feed</span>
                <span id="telemetry-clouds" className="metric-value mono">
                  {telemetry.cloudSourceLabel}
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Orbit TLEs</span>
                <span className="metric-value mono">
                  {telemetry.tleSyncStatus === 'live'
                    ? 'NORAD Live'
                    : telemetry.tleSyncStatus === 'syncing'
                      ? 'Syncing…'
                      : 'Cached Epoch'}
                </span>
              </div>
            </div>

            <span className="section-label">Ephemeris &amp; Renderer</span>
            <div className="metric-grid">
              <div className="metric-cell">
                <span className="metric-label">Frame Rate</span>
                <span className="metric-value mono">{telemetry.fps} FPS</span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">GPU Max Tex</span>
                <span className="metric-value mono">{telemetry.maxTextureSize} px</span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Solar Declination</span>
                <span className="metric-value mono">{telemetry.sunDeclinationDeg.toFixed(2)}°</span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Camera Altitude</span>
                <span className="metric-value mono">{telemetry.cameraAltitudeKm.toLocaleString()} km</span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Lunar Phase</span>
                <span className="metric-value">
                  {telemetry.moonPhaseName} ({Math.round(telemetry.moonPhaseFraction * 100)}%)
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Moon Distance</span>
                <span className="metric-value mono">{Math.round(telemetry.moonDistanceKm).toLocaleString()} km</span>
              </div>
            </div>

            <span className="section-label">Shortcuts</span>
            <div className="credits-block mono">
              <span>/ or ⌘K — Search locations &amp; satellites</span>
              <span>Space — Play / Pause simulation clock</span>
              <span>H — Toggle Zen Mode (hide HUD)</span>
              <span>Click Earth — Inspect surface coordinates</span>
            </div>

            <span className="section-label">Scientific Data Sources</span>
            <div className="credits-block">
              <span>
                Live global cloud cover from EUMETSAT near-real-time satellite composites (3h refresh); fallback 8K NASA Blue &amp; Black Marble (Solar System Scope, CC BY 4.0).
              </span>
              <span>
                Live space-weather auroral ovals &amp; Planetary Kp index from NOAA Space Weather Prediction Center (OVATION Prime).
              </span>
              <span>
                Elevation &amp; bathymetry from GEBCO / NASA Visible Earth; Lunar relief from NASA SVS CGI Moon Kit (LRO/LOLA).
              </span>
              <span>
                Ephemeris powered by astronomy-engine (VSOP87/ELP2000) &amp; satellite.js (SGP4) with live NORAD TLE sync.
              </span>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
