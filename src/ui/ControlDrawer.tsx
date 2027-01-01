import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatCoordDD } from '@/engine/math/geo';
import { ExplorePanel, type ExplorePanelProps } from './explore/ExplorePanel';
import { classifyMagnitudeTier } from '@/services/planetaryEventsService';
import { itemsToShow } from '@/engine/eventFeeds';
import { combinedFeedStatus } from '@/ui/feedStatus';
import { formatDepthKm } from '@/ui/place/placeFormatters';
import { useWallClockTick } from '@/ui/useWallClockTick';
import type {
  EventFeed,
  EventFeedStatus,
  LayerSettings,
  LiveEarthquake,
  LiveFeedStatus,
  LiveNaturalEvent,
  NaturalEventCategory,
  PlanetaryEventSelection,
  SatelliteTelemetry,
  TelemetrySnapshot,
} from '@/types/terra';

interface ControlDrawerProps {
  explore: ExplorePanelProps;
  layers: LayerSettings;
  telemetry: TelemetrySnapshot;
  onUpdateLayers: (patch: Partial<LayerSettings>) => void;
  onSelectSatellite: (noradId: number, follow?: boolean) => void;
  onSelectEvent: (selection: PlanetaryEventSelection) => void;
  onClose: () => void;
}

type DrawerTab = 'layers' | 'explore' | 'events' | 'satellites';
type EventFilter = 'all' | 'quakes' | 'storms' | 'volcanoes' | 'wildfires';
type EventFeedKey = 'earthquakes' | 'naturalEvents';

const isWildfire = (e: LiveNaturalEvent) => e.category === 'wildfires';
const isNotWildfire = (e: LiveNaturalEvent) => e.category !== 'wildfires';
const isStormOrIce = (e: LiveNaturalEvent) => e.category === 'severeStorms' || e.category === 'seaLakeIce';
const isVolcano = (e: LiveNaturalEvent) => e.category === 'volcanoes';

const FEED_BADGES: Record<EventFeedStatus, { text: string; isLive: boolean }> = {
  live: { text: 'LIVE', isLive: true },
  syncing: { text: 'SYNCING', isLive: false },
  cached: { text: 'CACHED', isLive: false },
  unavailable: { text: 'OFFLINE', isLive: false },
};

const FEED_NAMES: Record<EventFeedKey, string> = { earthquakes: 'USGS earthquake', naturalEvents: 'NASA EONET' };

const FILTER_FEEDS: Record<EventFilter, readonly EventFeedKey[]> = {
  all: ['earthquakes', 'naturalEvents'],
  quakes: ['earthquakes'],
  storms: ['naturalEvents'],
  volcanoes: ['naturalEvents'],
  wildfires: ['naturalEvents'],
};

/**
 * Text about an event feed. Only a loaded feed has items to count: before that it is syncing or
 * unavailable, which is not the same as having no events.
 */
function feedText<T>(
  feed: EventFeed<T>,
  text: { syncing: string; unavailable: string; loaded: (items: readonly T[], cached: boolean) => string },
): string {
  switch (feed.status) {
    case 'syncing':
      return text.syncing;
    case 'unavailable':
      return text.unavailable;
    default:
      return text.loaded(feed.items, feed.status === 'cached');
  }
}

/** A filter button's count: a dash until the feed has loaded. */
function feedTally<T>(feed: EventFeed<T>, keep: (item: T) => boolean = () => true): string {
  return feedText(feed, { syncing: '…', unavailable: '—', loaded: (items) => String(items.filter(keep).length) });
}

function emptyEventsMessage(
  filter: EventFilter,
  feedsByKey: {
    earthquakes: EventFeed<LiveEarthquake>;
    naturalEvents: EventFeed<LiveNaturalEvent>;
  },
): string {
  const feeds = FILTER_FEEDS[filter];
  if (feeds.some((key) => feedsByKey[key].status === 'syncing')) return 'Syncing live planetary hazards…';
  const down = feeds.filter((key) => feedsByKey[key].status === 'unavailable').map((key) => FEED_NAMES[key]);
  if (down.length > 1) return 'The USGS and NASA EONET feeds are unavailable right now.';
  if (down.length === 1) return `The ${down[0]} feed is unavailable right now.`;
  return 'No active events in this filter.';
}

const DRAWER_TABS: { id: DrawerTab; label: string }[] = [
  { id: 'layers', label: 'Layers' },
  { id: 'explore', label: 'Explore' },
  { id: 'events', label: 'Events' },
  { id: 'satellites', label: 'Satellites' },
];

interface SwitchRowProps {
  id: string;
  label: string;
  /** Visible secondary line (kept for live status / counts only). */
  sublabel?: string;
  /** Tooltip-only description, keeps the core list calm. */
  hint?: string;
  checked: boolean;
  onToggle: () => void;
  nested?: boolean;
  /** Parent layer is off: still operable, visually de-emphasised. */
  inactive?: boolean;
  badge?: {
    text: string;
    isLive?: boolean;
  };
}

function SwitchRow({ id, label, sublabel, hint, checked, onToggle, nested, inactive, badge }: SwitchRowProps) {
  return (
    <div
      className={`toggle-row${nested ? ' is-nested' : ''}${inactive ? ' is-inactive' : ''}`}
      title={hint}
    >
      <div className="toggle-text" onClick={onToggle}>
        <span className="toggle-title-row">
          <span className="toggle-title">{label}</span>
          {badge && (
            <span className={`status-badge status-badge-xs mono${badge.isLive ? ' is-live' : ''}`}>
              {badge.text}
            </span>
          )}
        </span>
        {sublabel && <span className="toggle-sub">{sublabel}</span>}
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

function formatCompactAge(timeMs: number, nowMs = Date.now()): string {
  const diffMin = Math.max(0, Math.round((nowMs - timeMs) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

interface LayersTabContentProps {
  layers: LayerSettings;
  cloudSyncStatus: LiveFeedStatus;
  cloudSourceLabel: string;
  auroraSyncStatus: LiveFeedStatus;
  kpIndex: number | null;
  geomagneticScale: string;
  auroraMaxProb: number | null;
  earthquakes: EventFeed<LiveEarthquake>;
  naturalEvents: EventFeed<LiveNaturalEvent>;
  advancedOpen: boolean;
  onToggleAdvanced: () => void;
  onUpdateLayers: (patch: Partial<LayerSettings>) => void;
}

const LayersTabContent = memo(function LayersTabContent({
  layers,
  cloudSyncStatus,
  cloudSourceLabel,
  auroraSyncStatus,
  kpIndex,
  geomagneticScale,
  auroraMaxProb,
  earthquakes,
  naturalEvents,
  advancedOpen,
  onToggleAdvanced,
  onUpdateLayers,
}: LayersTabContentProps) {
  const toggle = (key: keyof LayerSettings) => {
    onUpdateLayers({ [key]: !layers[key] } as Partial<LayerSettings>);
  };

  const cloudBadge = !layers.liveClouds
    ? { text: 'NASA', isLive: false }
    : cloudSyncStatus === 'live'
      ? { text: 'LIVE', isLive: true }
      : cloudSyncStatus === 'syncing'
        ? { text: 'SYNCING', isLive: false }
        : { text: 'FALLBACK', isLive: false };

  const auroraBadge = !layers.liveAurora
    ? { text: 'PROCEDURAL', isLive: false }
    : auroraSyncStatus === 'live'
      ? { text: 'LIVE', isLive: true }
      : auroraSyncStatus === 'syncing'
        ? { text: 'SYNCING', isLive: false }
        : { text: 'FALLBACK', isLive: false };

  const quakesBadge = FEED_BADGES[earthquakes.status];

  const liveAuroraSub =
    layers.liveAurora && auroraSyncStatus === 'live'
      ? `Kp ${kpIndex !== null ? kpIndex.toFixed(2) : '—'} · ${geomagneticScale} · Peak ${auroraMaxProb ?? 0}%`
      : 'NOAA SWPC 5-min oval & Planetary Kp index';

  const liveCloudSub =
    layers.liveClouds && cloudSyncStatus === 'live'
      ? `${cloudSourceLabel} · real-time weather`
      : 'EUMETSAT every 3h · NASA mosaic offline';

  const elevationFactorLabel = `${(layers.displacementScale / 0.018).toFixed(1)}×`;

  return (
    <>
      <span className="section-label">Earth</span>
      <SwitchRow
        id="toggle-clouds"
        label="Clouds"
        hint={layers.liveClouds && cloudSyncStatus === 'live' ? 'Live EUMETSAT weather satellite imagery' : 'Animated NASA cloud mosaic'}
        checked={layers.clouds}
        onToggle={() => toggle('clouds')}
        badge={layers.clouds ? cloudBadge : undefined}
      />
      <SwitchRow
        id="toggle-city-lights"
        label="City lights"
        hint="HDR night-side urban illumination (Black Marble)"
        checked={layers.cityLights}
        onToggle={() => toggle('cityLights')}
      />
      <SwitchRow
        id="toggle-auroras"
        label="Auroras"
        hint="Volumetric night-side auroral curtains"
        checked={layers.auroras}
        onToggle={() => toggle('auroras')}
        badge={layers.auroras ? auroraBadge : undefined}
      />
      <SwitchRow
        id="toggle-terrain"
        label="3D terrain"
        hint="GEBCO vertex displacement & mountain normals"
        checked={layers.terrainRelief}
        onToggle={() => toggle('terrainRelief')}
      />

      <SwitchRow
        id="toggle-country-borders"
        label="Country borders"
        hint="Approximate land borders from Natural Earth"
        checked={layers.countryBorders}
        onToggle={() => toggle('countryBorders')}
      />
      <SwitchRow
        id="toggle-graticule"
        label="Latitude & longitude"
        hint="15° grid with a brighter equator and prime meridian"
        checked={layers.graticule}
        onToggle={() => toggle('graticule')}
      />
      <span className="section-label">Live events</span>
      <SwitchRow
        id="toggle-earthquakes"
        label="Earthquakes"
        sublabel={feedText(earthquakes, {
          syncing: 'Syncing USGS feed…',
          unavailable: 'Feed unavailable',
          loaded: (quakes, cached) => `${quakes.length} ${cached ? 'cached' : 'live'} · USGS M2.5+ 24h`,
        })}
        checked={layers.earthquakes}
        onToggle={() => toggle('earthquakes')}
        badge={quakesBadge}
      />
      <SwitchRow
        id="toggle-natural-events"
        label="Storms, volcanoes & ice"
        sublabel={feedText(naturalEvents, {
          syncing: 'Syncing NASA EONET feed…',
          unavailable: 'Feed unavailable',
          loaded: (events, cached) =>
            `${events.filter(isNotWildfire).length} ${cached ? 'cached' : 'active'} · NASA EONET`,
        })}
        checked={layers.naturalEvents}
        onToggle={() => toggle('naturalEvents')}
      />

      <span className="section-label">Space</span>
      <SwitchRow
        id="toggle-satellites"
        label="Satellites"
        hint="Live SGP4 trajectories (ISS, Hubble, NOAA…)"
        checked={layers.satellites}
        onToggle={() => toggle('satellites')}
      />
      <SwitchRow
        id="toggle-landmarks"
        label="Landmarks"
        hint="Cities, natural wonders & spaceports"
        checked={layers.landmarks}
        onToggle={() => toggle('landmarks')}
      />
      <SwitchRow
        id="toggle-moon"
        label="Moon"
        hint="Real-time phase & NASA LRO crater relief"
        checked={layers.moon}
        onToggle={() => toggle('moon')}
      />

      <button
        id="layers-advanced-toggle"
        type="button"
        className={`accordion-toggle${advancedOpen ? ' is-open' : ''}`}
        aria-expanded={advancedOpen}
        aria-controls={advancedOpen ? 'layers-advanced-panel' : undefined}
        onClick={onToggleAdvanced}
      >
        <span>Advanced &amp; Simulation</span>
        <span className="accordion-meta">
          <span className="accordion-count mono">8</span>
          <svg className="accordion-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {advancedOpen && (
        <div id="layers-advanced-panel" className="advanced-panel" role="region" aria-label="Advanced and simulation settings">
          <span className="section-label">Atmosphere &amp; clouds</span>
          <SwitchRow
            id="toggle-atmosphere"
            label="Rayleigh / Mie atmosphere"
            sublabel="Horizon glow & terminator scattering"
            checked={layers.atmosphere}
            onToggle={() => toggle('atmosphere')}
          />
          <SwitchRow
            id="toggle-live-clouds"
            label="Live satellite clouds"
            sublabel={layers.clouds ? liveCloudSub : 'Applies when Clouds is on'}
            checked={layers.liveClouds}
            onToggle={() => toggle('liveClouds')}
            nested
            inactive={!layers.clouds}
            badge={cloudBadge}
          />
          <SwitchRow
            id="toggle-cloud-shadows"
            label="Cloud shadows"
            sublabel={layers.clouds ? 'Solar shadow raycast onto the surface' : 'Applies when Clouds is on'}
            checked={layers.cloudShadows}
            onToggle={() => toggle('cloudShadows')}
            nested
            inactive={!layers.clouds}
          />

          <span className="section-label">Auroras &amp; terrain</span>
          <SwitchRow
            id="toggle-live-aurora"
            label="Live NOAA OVATION"
            sublabel={layers.auroras ? liveAuroraSub : 'Applies when Auroras is on'}
            checked={layers.liveAurora}
            onToggle={() => toggle('liveAurora')}
            nested
            inactive={!layers.auroras}
            badge={auroraBadge}
          />
          <label className={`slider-group is-nested${layers.terrainRelief ? '' : ' is-inactive'}`}>
            <span className="slider-meta">
              <span>Elevation exaggeration</span>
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

          <span className="section-label">Events</span>
          <SwitchRow
            id="toggle-wildfires"
            label="Active wildfires"
            sublabel={feedText(naturalEvents, {
              syncing: 'Syncing NASA EONET feed…',
              unavailable: 'Feed unavailable',
              loaded: (events, cached) =>
                `${events.filter(isWildfire).length} ${cached ? 'cached' : 'open'} EONET hotspots (opt-in)`,
            })}
            checked={layers.wildfires}
            onToggle={() => toggle('wildfires')}
          />

          <span className="section-label">Moon &amp; orbit</span>
          <SwitchRow
            id="toggle-true-moon"
            label="True Moon distance (60.3 R⊕)"
            sublabel={layers.moon ? 'Physical scale vs orbital showcase' : 'Applies when Moon is on'}
            checked={layers.trueMoonScale}
            onToggle={() => toggle('trueMoonScale')}
            nested
            inactive={!layers.moon}
          />
          <SwitchRow
            id="toggle-ecliptic-tilt"
            label="23.44° axial obliquity"
            sublabel="Tilt Earth’s axis relative to the ecliptic"
            checked={layers.eclipticTilt}
            onToggle={() => toggle('eclipticTilt')}
          />
        </div>
      )}
    </>
  );
});

interface EventsTabContentProps {
  earthquakes: EventFeed<LiveEarthquake>;
  naturalEvents: EventFeed<LiveNaturalEvent>;
  selectedEvent: PlanetaryEventSelection | null;
  eventFilter: EventFilter;
  onSetEventFilter: (filter: EventFilter) => void;
  onSelectEvent: (selection: PlanetaryEventSelection) => void;
}

const EventsTabContent = memo(function EventsTabContent({
  earthquakes,
  naturalEvents,
  selectedEvent,
  eventFilter,
  onSetEventFilter,
  onSelectEvent,
}: EventsTabContentProps) {
  // The Events tab lists both feeds, so its header is live while either one is.
  const eventsBadge = FEED_BADGES[combinedFeedStatus([earthquakes.status, naturalEvents.status])];

  const filteredEvents = useMemo<PlanetaryEventSelection[]>(() => {
    const natural = itemsToShow(naturalEvents);
    const stormAndIceEvents = natural.filter(isStormOrIce);
    const volcanoEvents = natural.filter(isVolcano);
    const wildfireEvents = natural.filter(isWildfire);
    const quakes: PlanetaryEventSelection[] = itemsToShow(earthquakes).map((event) => ({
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
  }, [eventFilter, earthquakes, naturalEvents]);

  const nowMs = useWallClockTick(filteredEvents.some((sel) => sel.kind === 'earthquake'));

  return (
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
            { id: 'quakes', label: `Quakes (${feedTally(earthquakes)})` },
            { id: 'storms', label: `Storms & Ice (${feedTally(naturalEvents, isStormOrIce)})` },
            { id: 'volcanoes', label: `Volcanoes (${feedTally(naturalEvents, isVolcano)})` },
            { id: 'wildfires', label: `Fires (${feedTally(naturalEvents, isWildfire)})` },
          ] as { id: EventFilter; label: string }[]
        ).map((f) => (
          <button
            key={f.id}
            id={`event-filter-${f.id}`}
            type="button"
            aria-pressed={eventFilter === f.id}
            className={`event-filter-btn mono${eventFilter === f.id ? ' is-active' : ''}`}
            onClick={() => onSetEventFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filteredEvents.length === 0 ? (
        <div className="credits-block mono">
          {emptyEventsMessage(eventFilter, { earthquakes, naturalEvents })}
        </div>
      ) : (
        <div className="sat-list">
          {filteredEvents.map((sel, idx) => {
            const isSelected =
              selectedEvent?.kind === sel.kind &&
              selectedEvent?.event.id === sel.event.id;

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
                    <span>Depth {formatDepthKm(eq.depthKm, 0)}</span>
                    <span>{formatCompactAge(eq.timeMs, nowMs)}</span>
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
  );
});

export function ControlDrawer({
  layers,
  explore,
  telemetry,
  onUpdateLayers,
  onSelectSatellite,
  onSelectEvent,
  onClose,
}: ControlDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('layers');
  const [eventFilter, setEventFilter] = useState<EventFilter>('all');
  const [infoOpen, setInfoOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const tabRefs = useRef<Partial<Record<DrawerTab, HTMLButtonElement | null>>>({});

  // Move focus into the drawer when it opens so keyboard users land on the tablist.
  useEffect(() => {
    tabRefs.current.layers?.focus({ preventScroll: true });
  }, []);

  const handleToggleAdvanced = useCallback(() => {
    setAdvancedOpen((o) => !o);
  }, []);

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
      setInfoOpen(false);
      tabRefs.current[nextTab]?.focus();
    }
  };

  return (
    <aside
      id="control-drawer"
      className="control-drawer glass-panel hud-interactive"
      aria-label="Layers, explorer, events and satellites"
    >
      <div className="drawer-header">
        <h2 className="drawer-title">{infoOpen ? 'Telemetry & credits' : 'Layers & data'}</h2>
        <div className="drawer-header-actions">
          <button
            id="drawer-info-btn"
            type="button"
            className={`drawer-icon-btn${infoOpen ? ' is-active' : ''}`}
            aria-expanded={infoOpen}
            aria-controls={infoOpen ? 'drawer-info-panel' : undefined}
            aria-label={infoOpen ? 'Hide telemetry, shortcuts and credits' : 'Show telemetry, shortcuts and credits'}
            title="Telemetry, shortcuts & credits"
            onClick={() => setInfoOpen((o) => !o)}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v6M12 7.5v.01" />
            </svg>
          </button>
          <button
            id="drawer-close-btn"
            type="button"
            className="drawer-icon-btn"
            aria-label="Close layers panel"
            title="Close (Esc)"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
      </div>

      <div className="segments drawer-tabs" role="tablist" aria-label="Control panels">
        {DRAWER_TABS.map((t, idx) => {
          const isActive = !infoOpen && tab === t.id;
          return (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              type="button"
              role="tab"
              tabIndex={tab === t.id ? 0 : -1}
              aria-selected={isActive}
              aria-controls={isActive ? `panel-${t.id}` : undefined}
              className={`segment${isActive ? ' is-active' : ''}`}
              onClick={() => {
                setTab(t.id);
                setInfoOpen(false);
              }}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {!infoOpen && (
      <div
        key={tab}
        id={`panel-${tab}`}
        className="drawer-body"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
      >
        {tab === 'layers' && (
          <LayersTabContent
            layers={layers}
            cloudSyncStatus={telemetry.cloudSyncStatus}
            cloudSourceLabel={telemetry.cloudSourceLabel}
            auroraSyncStatus={telemetry.auroraSyncStatus}
            kpIndex={telemetry.kpIndex}
            geomagneticScale={telemetry.geomagneticScale}
            auroraMaxProb={telemetry.auroraMaxProb}
            earthquakes={telemetry.earthquakes}
            naturalEvents={telemetry.naturalEvents}
            advancedOpen={advancedOpen}
            onToggleAdvanced={handleToggleAdvanced}
            onUpdateLayers={onUpdateLayers}
          />
        )}

        {tab === 'explore' && <ExplorePanel {...explore} />}

        {tab === 'events' && (
          <EventsTabContent
            earthquakes={telemetry.earthquakes}
            naturalEvents={telemetry.naturalEvents}
            selectedEvent={telemetry.selectedEvent}
            eventFilter={eventFilter}
            onSetEventFilter={setEventFilter}
            onSelectEvent={onSelectEvent}
          />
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
            {telemetry.satellites.some((sat) => sat.isRough) && (
              <p className="metric-sub" style={{ margin: 0 }}>
                ≈ Only a guess: this is more than ten days from the orbit data.
              </p>
            )}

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
                        {sat.isRough && '≈ '}
                        {formatCoordDD(sat.lat, 'N', 'S', 0)}, {formatCoordDD(sat.lon, 'E', 'W', 0)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
        </div>
      )}

      {infoOpen && (
        <div
          id="drawer-info-panel"
          className="drawer-body"
          role="region"
          aria-label="Telemetry, shortcuts and data credits"
        >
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
                  {feedText(telemetry.earthquakes, {
                    syncing: 'Syncing…',
                    unavailable: 'Unavailable',
                    loaded: (quakes, cached) => `${quakes.length} M2.5+${cached ? ' (cached)' : ''}`,
                  })}
                </span>
              </div>
              <div className="metric-cell">
                <span className="metric-label">Active Hazards</span>
                <span id="telemetry-hazards" className="metric-value mono">
                  {feedText(telemetry.naturalEvents, {
                    syncing: 'Syncing…',
                    unavailable: 'Unavailable',
                    loaded: (events, cached) => `${events.length} EONET${cached ? ' (cached)' : ''}`,
                  })}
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
              <span>/ or ⌘K — Search places &amp; satellites</span>
              <span>Space — Play / Pause simulation clock</span>
              <span>H — Toggle Zen Mode (hide HUD)</span>
              <span>Esc — Close the topmost panel, one at a time</span>
              <span>Click Earth — Inspect coords &amp; live weather</span>
              <span>Shift + Click — Measure 3D great-circle arc</span>
            </div>

            <span className="section-label">Scientific Data Sources</span>
            <div className="credits-block">
              <span>Approximate land borders from Natural Earth, 1:110m. Simplified for global views.</span>
              <span>
                EUMETSAT cloud cover updates every three hours. The bundled NASA maps use 2K, 4K or 8K imagery from Solar System Scope (CC BY 4.0).
              </span>
              <span>
                Live space-weather auroral ovals &amp; Planetary Kp index from NOAA Space Weather Prediction Center (OVATION Prime).
              </span>
              <span>
                Real-time seismic activity from USGS Earthquake Hazards Program (M2.5+ 24h) &amp; global active volcanoes, storms, ice, and wildfires from NASA EONET v3.
              </span>
              <span>
                Live surface temperature, wind, cloud cover, and sea-level pressure via Open-Meteo real-time weather API; place search via Open-Meteo Geocoding.
              </span>
              <span>
                Place summaries, photos &amp; facts from Wikipedia, Wikimedia Commons (CC BY-SA, per-file licenses) &amp; Wikidata (CC0); country flags by FlagCDN.
              </span>
              <span>
                Elevation &amp; bathymetry from GEBCO / NASA Visible Earth; Lunar relief from NASA SVS CGI Moon Kit (LRO/LOLA).
              </span>
              <span>
                Ephemeris powered by astronomy-engine (VSOP87/ELP2000) &amp; satellite.js (SGP4) on live NORAD orbits from CelesTrak.
              </span>
            </div>
        </div>
      )}
    </aside>
  );
}
