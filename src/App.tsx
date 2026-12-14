import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_LAYERS, EarthEngine } from '@/engine/EarthEngine';
import type {
  CameraPresetId,
  GeoLocation,
  LayerSettings,
  LoadProgress,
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

export function App() {
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<EarthEngine | null>(null);

  const [progress, setProgress] = useState<LoadProgress>(INITIAL_PROGRESS);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [layers, setLayers] = useState<LayerSettings>(DEFAULT_LAYERS);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPresetId | null>('orbital');

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const engine = new EarthEngine(host, {
      onTelemetry: (snap) => setTelemetry(snap),
      onProgress: (p) => setProgress(p),
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Global keyboard shortcuts (H = Zen Mode, Space = Play/Pause, Escape = Close panels)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if (inInput) return;

      if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setZenMode((z) => {
          if (!z && document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          return !z;
        });
      } else if (e.code === 'Space') {
        e.preventDefault();
        engineRef.current?.setPlaying(!telemetry.isPlaying);
      } else if (e.key === 'Escape') {
        if (zenMode) {
          setZenMode(false);
        } else if (drawerOpen) {
          setDrawerOpen(false);
        } else {
          engineRef.current?.clearSelection();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, telemetry.isPlaying, zenMode]);

  const handleUpdateLayers = useCallback((patch: Partial<LayerSettings>) => {
    setLayers((prev) => {
      const next = { ...prev, ...patch };
      engineRef.current?.updateLayers(patch);
      return next;
    });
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
    engineRef.current?.focusLocation(loc);
  }, []);

  const handleSelectSatellite = useCallback((noradId: number, follow = false) => {
    setActivePreset(null);
    setLayers((prev) => (prev.satellites ? prev : { ...prev, satellites: true }));
    engineRef.current?.selectSatellite(noradId, follow);
  }, []);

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
      <div ref={canvasHostRef} id="terra-canvas-host" className="terra-canvas-host" />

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

      <div className={`hud-layer${zenMode ? ' is-zen' : ''}`} aria-hidden={zenMode} inert={zenMode}>
        <TopBar
          simulationDateMs={telemetry.simulationDateMs}
          subsolarLat={telemetry.subsolarLat}
          subsolarLon={telemetry.subsolarLon}
          activePreset={activePreset}
          drawerOpen={drawerOpen}
          onSelectPreset={handleSelectPreset}
          onSelectLocation={handleSelectLocation}
          onSelectSatellite={(id) => handleSelectSatellite(id, false)}
          onToggleDrawer={() => setDrawerOpen((o) => !o)}
          onEnterZenMode={enterZenMode}
        />

        {drawerOpen && (
          <ControlDrawer
            layers={layers}
            telemetry={telemetry}
            onUpdateLayers={handleUpdateLayers}
            onSelectSatellite={handleSelectSatellite}
          />
        )}

        <InspectorCard
          inspection={telemetry.inspection}
          selectedSatellite={selectedSatellite}
          isFollowingSatellite={
            selectedSatellite !== null && telemetry.followingSatelliteId === selectedSatellite.noradId
          }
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
          <span>ALT {telemetry.cameraAltitudeKm.toLocaleString()} km</span>
          <span>·</span>
          <span>Click Earth to inspect</span>
        </div>
      </div>
    </main>
  );
}

export default App;
