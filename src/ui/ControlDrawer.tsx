import { useMemo, useRef, useState } from 'react';
import { formatCoordDD } from '@/engine/math/geo';
import { classifyMagnitudeTier } from '@/services/planetaryEventsService';
import type {
  LayerSettings,
  NaturalEventCategory,
  PlanetaryEventSelection,
  SatelliteTelemetry,
  TelemetrySnapshot,
} from '@/types/terra';

interface ControlDrawerProps {
  layers: LayerSettings;
  telemetry: TelemetrySnapshot;
  onUpdateLayers: (patch: Partial<LayerSettings>) => void;
  onSelectSatellite: (noradId: number, follow?: boolean) => void;
  onSelectEvent: (selection: PlanetaryEventSelection) => void;
}

type DrawerTab = 'layers' | 'events' | 'satellites' | 'telemetry';
type EventFilter = 'all' | 'quakes' | 'storms' | 'volcanoes' | 'wildfires';

const DRAWER_TABS: { id: DrawerTab; label: string }[] = [
  { id: 'layers', label: 'Layers' },
  { id: 'events', label: 'Events' },
  { id: 'satellites', label: 'Satellites' },
  { id: 'telemetry', label: 'Telemetry' },
];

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

const NATURAL_DOT_COLORS: Record<NaturalEventCategory, string> = {
  volcanoes: '#fb7185',
  severeStorms: '#38bdf8',
  wildfires: '#fb923c',
  seaLakeIce: '#7dd3fc',
};

const NATURAL_SHORT_LABEL: Record<NaturalEventCategory, string> = {
  volcanoes: 'VOLCANO',
  severeStorms: 'STORM',
  wildfires: 'WILDFIRE',
  seaLakeIce: 'SEA ICE',
};

function formatCompactAge(timeMs: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - timeMs) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function ControlDrawer({
  layers,
  telemetry,
  onUpdateLayers,
  onSelectSatellite,
  onSelectEvent,
}: ControlDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('layers');
  const [eventFilter, setEventFilter] = useState<EventFilter>('all');
  const tabRefs = useRef<Partial<Record<DrawerTab, HTMLButtonElement | null>>>({});

  const toggle = (key: keyof LayerSettings) => {
    onUpdateLayers({ [key]: !layers[key] } as Partial<LayerSettings>);
  };

  const hasCachedEvents = telemetry.earthquakes.length > 0 || telemetry.naturalEvents.length > 0;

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

  const eventsBadge =
    telemetry.eventsSyncStatus === 'live'
      ? { text: 'LIVE', isLive: true }
      : telemetry.eventsSyncStatus === 'syncing'
        ? { text: 'SYNCING', isLive: false }
        : hasCachedEvents
          ? { text: 'CACHED', isLive: false }
          : { text: 'OFFLINE', isLive: false };

  const liveAuroraSub =
    layers.liveAurora && telemetry.auroraSyncStatus === 'live'
      ? `Kp ${telemetry.kpIndex !== null ? telemetry.kpIndex.toFixed(2) : '—'} · ${telemetry.geomagneticScale} · Peak ${telemetry.auroraMaxProb ?? 0}%`
      : 'NOAA SWPC 5-min oval & Planetary Kp index';

  const liveCloudSub =
    layers.liveClouds && telemetry.cloudSyncStatus === 'live'
      ? `${telemetry.cloudSourceLabel} · real-time weather`
      : 'EUMETSAT 3h global feed vs 8K NASA mosaic';

  const { nonFireNatural, wildfireEvents, stormAndIceEvents, volcanoEvents } = useMemo(() => {
    const nonFire = telemetry.naturalEvents.filter((e) => e.category !== 'wildfires');
    const fires = telemetry.naturalEvents.filter((e) => e.category === 'wildfires');
    const stormsIce = telemetry.naturalEvents.filter(
      (e) => e.category === 'severeStorms' || e.category === 'seaLakeIce',
    );
    const volcanoes = telemetry.naturalEvents.filter((e) => e.category === 'volcanoes');
    return {
      nonFireNatural: nonFire,
      wildfireEvents: fires,
      stormAndIceEvents: stormsIce,
      volcanoEvents: volcanoes,
    };
  }, [telemetry.naturalEvents]);

  const filteredEvents = useMemo<PlanetaryEventSelection[]>(() => {
    const quakes: PlanetaryEventSelection[] = telemetry.earthquakes.map((event) => ({
      kind: 'earthquake',
      event,
    }));
    const storms: PlanetaryEventSelection[] = stormAndIceEvents.map((event) => ({
      kind: 'natural',
      event,
    }));
    const volcanoes: PlanetaryEventSelection[] = volcanoEvents.map((event) => ({
      kind: 'natural',
      event,
    }));
    const fires: PlanetaryEventSelection[] = wildfireEvents.map((event) => ({
      kind: 'natural',
      event,
    }));

    switch (eventFilter) {
      case 'quakes':
        return quakes;
      case 'storms':
        return storms;
      case 'volcanoes':
        return volcanoes;
      case 'wildfires':
        return fires;
      case 'all':
      default: {
        // Round-robin interleave across active hazard categories so high-volume feeds never starve others
        const buckets = [storms, volcanoes, quakes, fires].filter((b) => b.length > 0);
        const interleaved: PlanetaryEventSelection[] = [];
        let cursor = 0;
        while (interleaved.length < 80) {
          let added = false;
          for (const bucket of buckets) {
            if (cursor < bucket.length && interleaved.length < 80) {
              interleaved.push(bucket[cursor]);
              added = true;
            }
          }
          if (!added) break;
          cursor++;
        }
        return interleaved;
      }
    }
  }, [eventFilter, stormAndIceEvents, telemetry.earthquakes, volcanoEvents, wildfireEvents]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % DRAWER_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + DRAWER_TABS.length) % DRAWER_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = DRAWER_TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const nextTab = DRAWER_TABS[nextIdx].id;
      setTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  const elevationFactorLabel = `${(layers.displacementScale / 0.018).toFixed(1)}×`;
  const eventAgeWord = telemetry.eventsSyncStatus === 'live' ? 'live' : 'cached';

  return (
    <aside id="control-drawer" className="control-drawer glass-panel hud-interactive" aria-label="Simulation controls">
      <div className="drawer-tabs" role="tablist" aria-label="Control panels">
        {DRAWER_TABS.map((t, idx) => (
          <button
            key={t.id}
            id={`tab-${t.id}`}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            tabIndex={tab === t.id ? 0 : -1}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            className={`drawer-tab${tab === t.id ? ' is-active' : ''}`}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => handleTabKeyDown(e, idx)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div
        id={`panel-${tab}`}
        className="drawer-body"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
      >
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
                  <span className="mono">{elevationFactorLabel}</span>
                </span>
                <input
                  id="slider-displacement"
                  type="range"
                  className="terra-range"
                  min={0.004}
                  max={0.048}
                  step={0.002}
                  value={layers.displacementScale}
                  aria-valuetext={`${elevationFactorLabel} vertical exaggeration`}
                  onChange={(e) => onUpdateLayers({ displacementScale: Number(e.target.value) })}
                />
              </label>
            )}

            <span className="section-label">Live Planetary Events</span>
            <SwitchRow
              id="toggle-earthquakes"
              label="Earthquakes (USGS 24h)"
              sublabel={
                telemetry.earthquakes.length > 0
                  ? `${telemetry.earthquakes.length} ${eventAgeWord} M2.5+ seismic pulse rings`
                  : telemetry.eventsSyncStatus === 'syncing'
                    ? 'Syncing USGS seismic feed…'
                    : 'Seismic feed currently unavailable'
              }
              checked={layers.earthquakes}
              onToggle={() => toggle('earthquakes')}
              badge={eventsBadge}
            />
            <SwitchRow
              id="toggle-natural-events"
              label="Storms, Volcanoes & Ice"
              sublabel={`${nonFireNatural.length} active NASA EONET hazard beacons`}
              checked={layers.naturalEvents}
              onToggle={() => toggle('naturalEvents')}
            />
            <SwitchRow
              id="toggle-wildfires"
              label="Active Wildfires (EONET)"
              sublabel={`${wildfireEvents.length} open wildfire hotspots (opt-in)`}
              checked={layers.wildfires}
              onToggle={() => toggle('wildfires')}
              nested
            />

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

        {tab === 'events' && (
          <>
            <div className="sat-status-bar">
              <span>USGS Seismic + NASA EONET</span>
              <span
                id="events-status-badge"
                className={`status-badge mono${eventsBadge.isLive ? ' is-live' : ''}`}
              >
                {eventsBadge.text}
              </span>
            </div>

            <div className="event-filter-bar" role="group" aria-label="Filter planetary events">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'quakes', label: `Quakes (${telemetry.earthquakes.length})` },
                  { id: 'storms', label: `Storms & Ice (${stormAndIceEvents.length})` },
                  { id: 'volcanoes', label: `Volcanoes (${volcanoEvents.length})` },
                  { id: 'wildfires', label: `Fires (${wildfireEvents.length})` },
                ] as { id: EventFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  id={`event-filter-${f.id}`}
                  type="button"
                  aria-pressed={eventFilter === f.id}
                  className={`event-filter-btn mono${eventFilter === f.id ? ' is-active' : ''}`}
                  onClick={() => setEventFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredEvents.length === 0 ? (
              <div className="credits-block mono">
                {telemetry.eventsSyncStatus === 'syncing'
                  ? 'Syncing live planetary hazards…'
                  : !hasCachedEvents
                    ? 'Live USGS/EONET hazard feeds are currently unavailable.'
                    : 'No active events in this filter.'}
              </div>
            ) : (
              <div className="sat-list">
                {filteredEvents.map((sel, idx) => {
                  const isSelected =
                    telemetry.selectedEvent?.kind === sel.kind &&
                    telemetry.selectedEvent?.event.id === sel.event.id;

                  if (sel.kind === 'earthquake') {
                    const eq = sel.event;
                    const tier = classifyMagnitudeTier(eq.mag);
                    const dotColor =
                      tier === 'strong' ? '#ef4444' : tier === 'moderate' ? '#f97316' : '#f59e0b';
                    return (
                      <button
                        key={`eq-${eq.id}`}
                        id={idx === 0 ? 'first-event-item' : undefined}
                        type="button"
                        aria-current={isSelected ? 'true' : undefined}
                        className={`sat-row${isSelected ? ' is-selected' : ''}`}
                        onClick={() => onSelectEvent(sel)}
                      >
                        <span className="sat-row-head">
                          <span className="sat-name-wrap">
                            <span className="sat-dot" style={{ background: dotColor }} />
                            <span className="event-title-ellipsis">{eq.place}</span>
                          </span>
                          <span className={`event-mag-pill mono is-quake-${tier}`}>
                            M{eq.mag.toFixed(1)}
                          </span>
                        </span>
                        <span className="sat-row-metrics mono">
                          <span>Depth {eq.depthKm.toFixed(0)} km</span>
                          <span>{formatCompactAge(eq.timeMs)}</span>
                          <span>
                            {formatCoordDD(eq.lat, 'N', 'S', 1)}, {formatCoordDD(eq.lon, 'E', 'W', 1)}
                          </span>
                        </span>
                      </button>
                    );
                  }

                  const ev = sel.event;
                  return (
                    <button
                      key={`ev-${ev.id}`}
                      id={idx === 0 ? 'first-event-item' : undefined}
                      type="button"
                      aria-current={isSelected ? 'true' : undefined}
                      className={`sat-row${isSelected ? ' is-selected' : ''}`}
                      onClick={() => onSelectEvent(sel)}
                    >
                      <span className="sat-row-head">
                        <span className="sat-name-wrap">
                          <span
                            className="sat-dot"
                            style={{ background: NATURAL_DOT_COLORS[ev.category] }}
                          />
                          <span className="event-title-ellipsis">{ev.title}</span>
                        </span>
                        <span className="sat-regime mono">{NATURAL_SHORT_LABEL[ev.category]}</span>
                      </span>
                      <span className="sat-row-metrics mono">
                        <span>{ev.dateIso ? ev.dateIso.slice(0, 10) : 'Active'}</span>
                        <span>
                          {formatCoordDD(ev.lat, 'N', 'S', 1)}, {formatCoordDD(ev.lon, 'E', 'W', 1)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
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
                    aria-current={isSelected ? 'true' : undefined}
                    className={`sat-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => onSelectSatellite(sat.noradId, false)}
                  >
                    <span className="sat-row-head">
                      <span className="sat-name-wrap">
                        <span className="sat-dot" style={{ background: sat.color }} />
                        <span>{sat.shortName}</span>
                      </span>
                      <span className="sat-regime mono">
                        {sat.regime} · {sat.inSunlight ? 'SUNLIT' : 'ECLIPSE'}
                      </span>
                    </span>
                    <span className="sat-row-metrics mono">
                      <span>{Math.round(sat.altitudeKm).toLocaleString()} km</span>
                      <span>{sat.velocityKms.toFixed(2)} km/s</span>
                      <span>
                        {formatCoordDD(sat.lat, 'N', 'S', 0)}, {formatCoordDD(sat.lon, 'E', 'W', 0)}
                      </span>
                    </span>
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
                  {!layers.liveAurora
                    ? 'Procedural (OVATION off)'
                    : telemetry.auroraMaxProb !== null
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
              <div className="metric-cell">
                <span className="metric-label">Quakes (24h)</span>
                <span id="telemetry-quakes" className="metric-value mono">
                  {telemetry.eventsSyncStatus === 'syncing' && !hasCachedEvents
                    ? 'Syncing…'
                    : telemetry.earthquakes.length > 0 || telemetry.eventsSyncStatus === 'live'
                      ? `${telemetry.earthquakes.length} M2.5+${telemetry.eventsSyncStatus === 'cached' ? ' (cached)' : ''}`
                      : 'Offline'}
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Active Hazards</span>
                <span id="telemetry-hazards" className="metric-value mono">
                  {telemetry.eventsSyncStatus === 'syncing' && !hasCachedEvents
                    ? 'Syncing…'
                    : telemetry.naturalEvents.length > 0 || telemetry.eventsSyncStatus === 'live'
                      ? `${telemetry.naturalEvents.length} EONET${telemetry.eventsSyncStatus === 'cached' ? ' (cached)' : ''}`
                      : 'Offline'}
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
              <span>Click Earth — Inspect coords &amp; live weather</span>
              <span>Shift + Click — Measure 3D great-circle arc</span>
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
                Real-time seismic activity from USGS Earthquake Hazards Program (M2.5+ 24h) &amp; global active volcanoes, storms, ice, and wildfires from NASA EONET v3.
              </span>
              <span>
                Live surface temperature, wind, cloud cover, and sea-level pressure via Open-Meteo real-time weather API.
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
