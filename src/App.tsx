import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_LAYERS, EarthEngine } from '@/engine/EarthEngine';
import { fetchSurfaceWeather } from '@/services/weatherService';
import type {
  CameraPresetId,
  GeoLocation,
  LayerSettings,
  LoadProgress,
  MeasurementEndpoint,
  PlanetaryEventSelection,
  SurfaceWeather,
  TelemetrySnapshot,
} from '@/types/terra';
import { ControlDrawer } from '@/ui/ControlDrawer';
import { InspectorCard } from '@/ui/InspectorCard';
import { LoadingCurtain } from '@/ui/LoadingCurtain';
import { TimeDeck } from '@/ui/TimeDeck';
import { TopBar } from '@/ui/TopBar';

const INITIAL_TELEMETRY: TelemetrySnapshot = {
  simulationDateMs: Date.now(),
  isLiveUtc: true,
  isPlaying: true,
  timeScale: 1,
  subsolarLat: 0,
  subsolarLon: 0,
  sunDeclinationDeg: 0,
  moonPhaseFraction: 0.5,
  moonPhaseName: 'Waxing Gibbous',
  moonDistanceKm: 384400,
  cameraAltitudeKm: 11150,
  fps: 60,
  maxTextureSize: 8192,
  satellites: [],
  selectedSatelliteId: null,
  followingSatelliteId: null,
  inspection: null,
  selectedEvent: null,
  earthquakes: [],
  naturalEvents: [],
  eventsSyncStatus: 'syncing',
  measurement: null,
  isMeasuring: false,
  tleSyncStatus: 'syncing',
  cloudSyncStatus: 'syncing',
  cloudSourceLabel: 'NASA 8K Mosaic',
  auroraSyncStatus: 'syncing',
  kpIndex: null,
  geomagneticScale: 'Syncing',
  auroraMaxProb: null,
  auroraObservationIso: null,
};

const INITIAL_PROGRESS: LoadProgress = {
  loaded: 0,
  total: 9,
  percent: 0,
  currentAsset: 'Initializing WebGL2 context',
  ready: false,
};

function parseViewHash(hash: string): { lat: number; lon: number; altKm?: number } | null {
  if (!hash || hash.length < 2) return null;
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(raw);
  const latRaw = params.get('lat');
  const lonRaw = params.get('lon');
  if (latRaw === null || lonRaw === null || latRaw.trim() === '' || lonRaw.trim() === '') {
    return null;
  }

  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null;
  }

  const altRaw = params.get('alt');
  const altNum = altRaw !== null && altRaw.trim() !== '' ? Number(altRaw) : undefined;
  const altKm = altNum !== undefined && Number.isFinite(altNum) ? altNum : undefined;
  return { lat, lon, altKm };
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
  }
  return false;
}

function ownsSpaceKey(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return ['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
  }
  return Boolean(
    target.closest(
      'button, a[href], select, summary, [role="switch"], [role="tab"], [role="option"], [role="button"], [role="checkbox"], [role="radio"]',
    ),
  );
}

interface KeyedWeatherState {
  key: string | null;
  data: SurfaceWeather | null;
  loading: boolean;
}

export function App() {
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<EarthEngine | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [progress, setProgress] = useState<LoadProgress>(INITIAL_PROGRESS);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [layers, setLayers] = useState<LayerSettings>(DEFAULT_LAYERS);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPresetId | null>('orbital');
  const [weatherState, setWeatherState] = useState<KeyedWeatherState>({
    key: null,
    data: null,
    loading: false,
  });
  const [weatherUnit, setWeatherUnit] = useState<'C' | 'F'>('C');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 2400);
  }, []);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const engine = new EarthEngine(host, {
      onTelemetry: (snap) => setTelemetry(snap),
      onProgress: (p) => setProgress(p),
    });
    engineRef.current = engine;

    const initialHashView = parseViewHash(window.location.hash);
    if (initialHashView) {
      setActivePreset(null);
      engine.restoreViewState(initialHashView.lat, initialHashView.lon, initialHashView.altKm);
    }

    const onHashChange = () => {
      if (!window.location.hash) {
        setActivePreset('orbital');
        engine.applyCameraPreset('orbital');
        return;
      }
      const parsed = parseViewHash(window.location.hash);
      if (parsed) {
        setActivePreset(null);
        engine.restoreViewState(parsed.lat, parsed.lon, parsed.altKm);
      }
    };
    window.addEventListener('hashchange', onHashChange);

    return () => {
      window.removeEventListener('hashchange', onHashChange);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Hydrate live Open-Meteo surface weather whenever an inspected coordinate changes (0.1° quantized)
  const weatherLat = telemetry.inspection
    ? Math.round(telemetry.inspection.lat * 10) / 10 || 0
    : null;
  const weatherLon = telemetry.inspection
    ? Math.round(telemetry.inspection.lon * 10) / 10 || 0
    : null;
  const weatherKey = weatherLat !== null && weatherLon !== null ? `${weatherLat},${weatherLon}` : null;

  useEffect(() => {
    if (weatherLat === null || weatherLon === null || weatherKey === null) {
      setWeatherState({ key: null, data: null, loading: false });
      return;
    }

    const controller = new AbortController();
    setWeatherState({ key: weatherKey, data: null, loading: true });

    void fetchSurfaceWeather(weatherLat, weatherLon, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setWeatherState({ key: weatherKey, data: result, loading: false });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setWeatherState({ key: weatherKey, data: null, loading: false });
      });

    return () => {
      controller.abort();
    };
  }, [weatherLat, weatherLon, weatherKey]);

  const activeWeather = weatherKey !== null && weatherState.key === weatherKey ? weatherState.data : null;
  const activeWeatherLoading =
    weatherKey !== null && (weatherState.key !== weatherKey || weatherState.loading);
  const hasMeasurement = telemetry.isMeasuring || telemetry.measurement !== null;
  const hudLoading = !progress.ready && !progress.error;
  const hudDisabled = zenMode || hudLoading;

  // Global keyboard shortcuts (H = Zen Mode, Space = Play/Pause, Escape = Close panels/cancel measure)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hudLoading) return;
      if (isTextEntryTarget(e.target)) return;

      const hasModifier = e.ctrlKey || e.metaKey || e.altKey;

      if (e.key.toLowerCase() === 'h' && !hasModifier && !e.repeat) {
        e.preventDefault();
        if (!zenMode && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        setZenMode((z) => !z);
      } else if (e.code === 'Space' && !hasModifier && !e.repeat) {
        if (ownsSpaceKey(e.target)) return;
        e.preventDefault();
        engineRef.current?.setPlaying(!telemetry.isPlaying);
      } else if (e.key === 'Escape') {
        if (zenMode) {
          setZenMode(false);
        } else if (hasMeasurement) {
          engineRef.current?.clearMeasurement();
        } else if (drawerOpen) {
          setDrawerOpen(false);
        } else {
          engineRef.current?.clearSelection();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, hasMeasurement, hudLoading, telemetry.isPlaying, zenMode]);

  const handleUpdateLayers = useCallback((patch: Partial<LayerSettings>) => {
    setLayers((prev) => ({ ...prev, ...patch }));
    engineRef.current?.updateLayers(patch);
  }, []);

  const handleSelectPreset = useCallback((preset: CameraPresetId) => {
    setActivePreset(preset);
    if (preset === 'himalayas') {
      setLayers((prev) => ({
        ...prev,
        terrainRelief: true,
        displacementScale: Math.max(prev.displacementScale, 0.028),
      }));
    } else if (preset === 'earth-moon') {
      setLayers((prev) => ({ ...prev, moon: true, trueMoonScale: false }));
    } else if (preset === 'iss') {
      setLayers((prev) => ({ ...prev, satellites: true }));
    } else if (preset === 'aurora') {
      setLayers((prev) => ({ ...prev, auroras: true }));
    }
    engineRef.current?.applyCameraPreset(preset);
  }, []);

  const handleSelectLocation = useCallback((loc: GeoLocation) => {
    setActivePreset(null);
    if (window.innerWidth <= 640) setDrawerOpen(false);
    engineRef.current?.focusLocation(loc);
  }, []);

  const handleSelectSatellite = useCallback((noradId: number, follow = false) => {
    setActivePreset(null);
    setLayers((prev) => (prev.satellites ? prev : { ...prev, satellites: true }));
    if (window.innerWidth <= 640) setDrawerOpen(false);
    engineRef.current?.selectSatellite(noradId, follow);
  }, []);

  const handleSelectEvent = useCallback((selection: PlanetaryEventSelection) => {
    setActivePreset(null);
    setLayers((prev) => {
      if (selection.kind === 'earthquake' && !prev.earthquakes) {
        return { ...prev, earthquakes: true };
      }
      if (selection.kind === 'natural') {
        if (selection.event.category === 'wildfires' && !prev.wildfires) {
          return { ...prev, wildfires: true };
        }
        if (selection.event.category !== 'wildfires' && !prev.naturalEvents) {
          return { ...prev, naturalEvents: true };
        }
      }
      return prev;
    });
    if (window.innerWidth <= 640) setDrawerOpen(false);
    engineRef.current?.selectPlanetaryEvent(selection, true);
  }, []);

  const handleToggleMeasure = useCallback(() => {
    if (hasMeasurement) {
      engineRef.current?.clearMeasurement();
    } else {
      engineRef.current?.startMeasurement();
    }
  }, [hasMeasurement]);

  const handleStartMeasureFrom = useCallback((endpoint: MeasurementEndpoint) => {
    engineRef.current?.startMeasurement(endpoint);
  }, []);

  const handleShareView = useCallback(() => {
    const view = engineRef.current?.getCameraViewState();
    if (!view) return;
    const hash = `#lat=${view.lat.toFixed(4)}&lon=${view.lon.toFixed(4)}&alt=${view.altKm}`;
    window.history.replaceState(null, '', hash);
    const fullUrl = window.location.href;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(fullUrl)
        .then(() => showToast('Viewpoint link copied'))
        .catch(() => showToast('Viewpoint hash updated'));
    } else {
      showToast('Viewpoint hash updated');
    }
  }, [showToast]);

  const handleCaptureSnapshot = useCallback(() => {
    try {
      const dataUrl = engineRef.current?.captureCleanSnapshotDataUrl();
      if (!dataUrl) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `terra-${stamp}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast('Clean PNG snapshot saved');
    } catch {
      showToast('Snapshot unavailable right now');
    }
  }, [showToast]);

  const selectedSatellite = useMemo(() => {
    if (telemetry.selectedSatelliteId === null) return null;
    return telemetry.satellites.find((s) => s.noradId === telemetry.selectedSatelliteId) ?? null;
  }, [telemetry.satellites, telemetry.selectedSatelliteId]);

  const enterZenMode = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setZenMode(true);
  }, []);

  return (
    <main className="terra-shell">
      <div
        ref={canvasHostRef}
        id="terra-canvas-host"
        className={`terra-canvas-host${telemetry.isMeasuring ? ' is-measuring' : ''}`}
      />

      <LoadingCurtain progress={progress} />

      {zenMode && (
        <button
          id="exit-zen-btn"
          type="button"
          className="zen-exit-btn glass-panel"
          onClick={() => setZenMode(false)}
        >
          Show HUD (H)
        </button>
      )}

      <div id="hud-toast-region" role="status" aria-live="polite" aria-atomic="true">
        {toastMessage && (
          <div id="hud-toast" className="hud-toast glass-panel mono">
            {toastMessage}
          </div>
        )}
      </div>

      <div
        className={`hud-layer${zenMode ? ' is-zen' : ''}`}
        aria-hidden={hudDisabled}
        inert={hudDisabled}
      >
        <TopBar
          simulationDateMs={telemetry.simulationDateMs}
          subsolarLat={telemetry.subsolarLat}
          subsolarLon={telemetry.subsolarLon}
          activePreset={activePreset}
          drawerOpen={drawerOpen}
          hasMeasurement={hasMeasurement}
          disabled={hudDisabled}
          onSelectPreset={handleSelectPreset}
          onSelectLocation={handleSelectLocation}
          onSelectSatellite={(id) => handleSelectSatellite(id, false)}
          onToggleDrawer={() => setDrawerOpen((o) => !o)}
          onToggleMeasure={handleToggleMeasure}
          onShareView={handleShareView}
          onCaptureSnapshot={handleCaptureSnapshot}
          onEnterZenMode={enterZenMode}
        />

        {drawerOpen && (
          <ControlDrawer
            layers={layers}
            telemetry={telemetry}
            onUpdateLayers={handleUpdateLayers}
            onSelectSatellite={handleSelectSatellite}
            onSelectEvent={handleSelectEvent}
          />
        )}

        <InspectorCard
          inspection={telemetry.inspection}
          selectedSatellite={selectedSatellite}
          selectedEvent={telemetry.selectedEvent}
          measurement={telemetry.measurement}
          isMeasuring={telemetry.isMeasuring}
          isFollowingSatellite={
            selectedSatellite !== null && telemetry.followingSatelliteId === selectedSatellite.noradId
          }
          weather={activeWeather}
          weatherLoading={activeWeatherLoading}
          weatherUnit={weatherUnit}
          onToggleWeatherUnit={() => setWeatherUnit((u) => (u === 'C' ? 'F' : 'C'))}
          onStartMeasureFrom={handleStartMeasureFrom}
          onClearMeasurement={() => engineRef.current?.clearMeasurement()}
          onRestartMeasurement={() => engineRef.current?.startMeasurement()}
          onClose={() => engineRef.current?.clearSelection()}
          onZoomCloser={() => engineRef.current?.zoomCloserToInspection()}
          onToggleFollowSatellite={(id) => engineRef.current?.toggleFollowSatellite(id)}
        />

        <TimeDeck
          simulationDateMs={telemetry.simulationDateMs}
          isLiveUtc={telemetry.isLiveUtc}
          isPlaying={telemetry.isPlaying}
          timeScale={telemetry.timeScale}
          onSetLiveUtc={() => engineRef.current?.setLiveUtc()}
          onTogglePlay={() => engineRef.current?.setPlaying(!telemetry.isPlaying)}
          onSetTimeScale={(scale) => engineRef.current?.setTimeScale(scale)}
          onScrubDateMs={(ms) => engineRef.current?.setSimulationDate(ms)}
        />

        <div className="altitude-chip glass-panel mono" aria-live="off">
          {telemetry.isMeasuring ? (
            <>
              <span className="measure-hint-accent">MEASURE MODE</span>
              <span>·</span>
              <span>Click Earth to drop point · Esc cancels</span>
            </>
          ) : (
            <>
              <span>ALT {telemetry.cameraAltitudeKm.toLocaleString()} km</span>
              <span>·</span>
              <span>Click to inspect · Shift+Click to measure</span>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

export default App;
