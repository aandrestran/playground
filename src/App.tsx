import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JourneyPosition } from '@/data/journeys';
import type { SolarEclipseInfo } from '@/engine/AstronomySystem';
import { getDateTimeFormatter } from '@/engine/dateTimeFormatCache';
import { EarthEngine } from '@/engine/EarthEngine';
import { DEFAULT_LAYERS } from '@/engine/settings';
import { NOT_LOADED } from '@/engine/eventFeeds';
import { eventLayer } from '@/engine/selection';
import { formatShareLink, parseShareLink, type ParsedLink } from '@/engine/shareLink';
import type { CameraViewState } from '@/engine/viewState';
import type { DebugApp } from '@/debug/terraDebug';
import { fetchSurfaceWeather } from '@/services/weatherService';
import type { SatellitePassSource } from '@/engine/satellitePasses';
import type {
  CameraPresetId,
  GeoLocation,
  LayerSettings,
  LoadProgress,
  MeasurementEndpoint,
  NearbyPlace,
  PlacePhoto,
  PlanetaryEventSelection,
  SatellitePass,
  SurfaceWeather,
  TelemetrySnapshot,
} from '@/types/terra';
import { ControlDrawer } from '@/ui/ControlDrawer';
import { JourneyGuide } from '@/ui/explore/ExplorePanel';
import { loadSavedPlaces, placeForInspection, samePlace, SAVED_PLACES_KEY, updateSavedPlaces } from '@/ui/explore/savedPlaces';
import { InspectorCard } from '@/ui/InspectorCard';
import { LoadingCurtain } from '@/ui/LoadingCurtain';
import { PhotoLightbox } from '@/ui/PhotoLightbox';
import {
  dismissOnOutsidePointer,
  isNarrowViewport,
  isTransientOverlay,
  OVERLAY_ROOTS,
  OVERLAY_TRIGGER_IDS,
  overlayAfterSearchOpened,
  overlayAfterSelection,
  resolveEscapeAction,
  shouldShowInspector,
  toggleOverlay,
  type ActiveHudOverlay,
} from '@/ui/hudState';
import { nearbyPlaceToGeoLocation } from '@/ui/place/placeFormatters';
import { usePlaceDetails } from '@/ui/place/usePlaceDetails';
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
  earthquakes: NOT_LOADED,
  naturalEvents: NOT_LOADED,
  measurement: null,
  isMeasuring: false,
  tleSyncStatus: 'syncing',
  cloudSyncStatus: 'syncing',
  cloudSourceLabel: 'NASA mosaic',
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

interface LightboxState {
  photos: PlacePhoto[];
  index: number;
  placeTitle: string;
  openerEl: HTMLElement | null;
}

export function App() {
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<EarthEngine | null>(null);
  const debugAppRef = useRef<DebugApp | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [progress, setProgress] = useState<LoadProgress>(INITIAL_PROGRESS);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY);
  const [layers, setLayers] = useState<LayerSettings>(DEFAULT_LAYERS);
  const [overlay, setOverlay] = useState<ActiveHudOverlay>('none');
  const [searchOpen, setSearchOpen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  );
  const [zenMode, setZenMode] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPresetId | null>('orbital');
  const [savedPlaces, setSavedPlaces] = useState(() => loadSavedPlaces());
  const [journeyPosition, setJourney] = useState<JourneyPosition | null>(null);
  const [weatherState, setWeatherState] = useState<KeyedWeatherState>({
    key: null,
    data: null,
    loading: false,
  });
  const [weatherUnit, setWeatherUnit] = useState<'C' | 'F'>('C');
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const placeDetailsState = usePlaceDetails(telemetry.inspection);
  const inspLat = telemetry.inspection?.lat ?? null;
  const inspLon = telemetry.inspection?.lon ?? null;
  const inspMatched = telemetry.inspection?.matchedLocation;
  const placeTitle = placeDetailsState.data?.title;
  const inspectedPlace = useMemo(
    () =>
      inspLat !== null && inspLon !== null
        ? placeForInspection({ lat: inspLat, lon: inspLon, matchedLocation: inspMatched }, placeTitle)
        : null,
    [inspLat, inspLon, inspMatched, placeTitle],
  );
  const isSaved = inspectedPlace !== null && savedPlaces.some((place) => samePlace(place, inspectedPlace));
  const currentStop = journeyPosition?.journey.stops[journeyPosition.index].place.id;
  const selectedPlaceId = telemetry.inspection?.matchedLocation?.id;
  const lightboxOpen = lightbox !== null;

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

  const handleSave = useCallback(
    (place: GeoLocation, save: boolean) => {
      const result = updateSavedPlaces(savedPlaces, place, save);
      setSavedPlaces(result.places);
      showToast(result.message);
    },
    [savedPlaces, showToast],
  );

  const handleRemoveSaved = useCallback(
    (place: GeoLocation) => {
      handleSave(place, false);
    },
    [handleSave],
  );

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SAVED_PLACES_KEY || event.key === null) setSavedPlaces(loadSavedPlaces());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  /** Fly to a saved view: it ends the journey or preset it replaces. */
  const showSavedView = useCallback((view: CameraViewState) => {
    setJourney(null);
    setActivePreset(null);
    engineRef.current?.restoreViewState(view);
  }, []);

  /** Open a share link (engine/shareLink.ts), with the layer switches showing the link's layers. */
  const openSharedLink = useCallback((link: ParsedLink) => {
    setJourney(null);
    setActivePreset(null);
    setLayers({ ...link.state.layers });
    engineRef.current?.openSharedLink(link);
  }, []);

  // A globe click, event, satellite, or dismissed inspection ends the current journey.
  useEffect(() => {
    if (currentStop && selectedPlaceId !== currentStop) setJourney(null);
  }, [currentStop, selectedPlaceId]);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const engine = new EarthEngine(host, {
      onTelemetry: (snap) => setTelemetry(snap),
      onProgress: (p) => setProgress(p),
      onBorderError: () => {
        setLayers((previous) => ({ ...previous, countryBorders: false }));
        showToast('Country borders unavailable');
      },
      onLinkOpened: (problems) => {
        if (problems.length === 0) return;
        const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : '';
        showToast(`Part of this link could not be shown: ${problems[0]}${more}`);
      },
    });
    engineRef.current = engine;

    const initialLink = parseShareLink(window.location.hash);
    if (initialLink) openSharedLink(initialLink);

    const onHashChange = () => {
      setJourney(null);
      if (!window.location.hash) {
        setActivePreset('orbital');
        engine.applyCameraPreset('orbital');
        return;
      }
      const link = parseShareLink(window.location.hash);
      if (link) openSharedLink(link);
    };
    window.addEventListener('hashchange', onHashChange);

    // ?debug installs window.__terra for `npm run drive` and the browser tests.
    let removeDebugHook: (() => void) | null = null;
    if (new URLSearchParams(window.location.search).has('debug')) {
      void import('@/debug/terraDebug').then(({ installDebugHook }) => {
        if (engineRef.current === engine) removeDebugHook = installDebugHook(engine, () => debugAppRef.current);
      });
    }

    return () => {
      removeDebugHook?.();
      window.removeEventListener('hashchange', onHashChange);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      engine.dispose();
      engineRef.current = null;
    };
  }, [openSharedLink, showToast]);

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
  const hudInert = hudDisabled || lightboxOpen;
  const drawerOpen = overlay === 'layers';
  const selectionKey = telemetry.selectedEvent
    ? `event:${telemetry.selectedEvent.kind}:${telemetry.selectedEvent.event.id}`
    : telemetry.selectedSatelliteId !== null
      ? `sat:${telemetry.selectedSatelliteId}`
      : telemetry.inspection
        ? `surface:${telemetry.inspection.lat.toFixed(3)},${telemetry.inspection.lon.toFixed(3)}`
        : null;
  const hasSelection = selectionKey !== null;
  const showInspector = shouldShowInspector({ overlay, viewportWidth, searchOpen });

  // Frame a focused place in the visible part of a narrow screen. Use layout
  // dimensions so the card's entrance animation never moves the camera.
  const keepClearOfCard = telemetry.inspection?.keepClearOfCard;
  useEffect(() => {
    if (keepClearOfCard) setActivePreset(null);
  }, [keepClearOfCard]);
  const frameSelection = keepClearOfCard && showInspector && !hudDisabled && isNarrowViewport(viewportWidth);
  useLayoutEffect(() => {
    if (!frameSelection) return;
    const engine = engineRef.current;
    const host = canvasHostRef.current;
    const card = document.getElementById('inspector-card');
    if (!engine || !host || !card) return;
    const update = () => engine.setPlaceCardSize(card.offsetWidth, card.offsetHeight);
    const observer = new ResizeObserver(update);
    observer.observe(card);
    observer.observe(host);
    update();
    return () => {
      observer.disconnect();
      engine.setPlaceCardSize(0, 0);
    };
  }, [frameSelection, placeDetailsState.key]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  /** Close the active overlay and hand focus back to the trigger that opened it. */
  const closeOverlay = useCallback((restoreFocus: boolean) => {
    setOverlay((current) => {
      if (current !== 'none' && restoreFocus) {
        const triggerId = OVERLAY_TRIGGER_IDS[current];
        window.requestAnimationFrame(() => document.getElementById(triggerId)?.focus());
      }
      return 'none';
    });
  }, []);

  const handleToggleOverlay = useCallback((target: Exclude<ActiveHudOverlay, 'none'>) => {
    setSearchOpen(false);
    setOverlay((current) => toggleOverlay(current, target));
  }, []);

  // Search and Layers can coexist on desktop, including before a window resize.
  useLayoutEffect(() => {
    if (searchOpen) setOverlay((current) => overlayAfterSearchOpened(current, viewportWidth));
  }, [searchOpen, viewportWidth]);

  // A drawer click can reselect the same object without changing the telemetry key.
  const revealSelection = useCallback(() => {
    setOverlay((current) => overlayAfterSelection(current, window.innerWidth));
  }, []);

  // Selections can also originate in the 3D scene.
  useEffect(() => {
    if (selectionKey !== null) revealSelection();
  }, [selectionKey, revealSelection]);

  // Close the photo lightbox whenever the inspected surface place changes or clears.
  useEffect(() => {
    setLightbox(null);
  }, [placeDetailsState.key]);

  // Click-outside (including the WebGL canvas) dismisses transient popovers.
  useEffect(() => {
    if (!isTransientOverlay(overlay)) return;
    const root = OVERLAY_ROOTS[overlay as Exclude<ActiveHudOverlay, 'none'>];
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const inside = Boolean(target?.closest(`[data-hud-overlay-root="${root}"]`));
      setOverlay((current) => dismissOnOutsidePointer(current, inside));
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [overlay]);

  // Global keyboard shortcuts (Lightbox first, H = Zen Mode, Space = Play/Pause, Escape = one-layer cascade)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hudLoading || e.defaultPrevented) return;
      if (lightboxOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (!e.repeat) setLightbox(null);
        }
        return;
      }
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
      } else if (e.key === 'Escape' && !e.repeat) {
        const action = resolveEscapeAction({
          zenMode,
          lightboxOpen,
          searchOpen,
          overlay,
          hasMeasurement,
          hasSelection,
        });
        if (action === 'none') return;
        e.preventDefault();
        if (action === 'exit-zen') setZenMode(false);
        else if (action === 'close-lightbox') setLightbox(null);
        else if (action === 'close-search') setSearchOpen(false);
        else if (action === 'close-overlay') closeOverlay(true);
        else if (action === 'cancel-measure') engineRef.current?.clearMeasurement();
        else if (action === 'clear-selection') engineRef.current?.clearSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    closeOverlay,
    hasMeasurement,
    hasSelection,
    hudLoading,
    lightboxOpen,
    overlay,
    searchOpen,
    telemetry.isPlaying,
    zenMode,
  ]);

  const handleUpdateLayers = useCallback((patch: Partial<LayerSettings>) => {
    setLayers((prev) => ({ ...prev, ...patch }));
    engineRef.current?.updateLayers(patch);
  }, []);

  const handleSelectPreset = useCallback((preset: CameraPresetId) => {
    setJourney(null);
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
    setJourney(null);
    setActivePreset(null);
    engineRef.current?.focusLocation(loc);
  }, []);

  const visitSavedPlace = useCallback(
    (place: GeoLocation) => {
      setSearchOpen(false);
      revealSelection();
      handleSelectLocation(place);
    },
    [handleSelectLocation, revealSelection],
  );

  const handleJourney = useCallback((position: JourneyPosition | null) => {
    setJourney(position);
    if (!position) {
      document.getElementById('bookmark-place-btn')?.focus();
      return;
    }
    setActivePreset(null);
    setSearchOpen(false);
    setOverlay('none');
    engineRef.current?.focusLocation(position.journey.stops[position.index].place);
  }, []);

  const handleOpenLightbox = useCallback(
    (photos: PlacePhoto[], index: number, openerEl: HTMLElement | null) => {
      if (photos.length === 0) return;
      const placeTitle =
        telemetry.inspection?.matchedLocation?.name ??
        placeDetailsState.data?.title ??
        'Earth Surface';
      setLightbox({ photos, index, placeTitle, openerEl });
    },
    [placeDetailsState.data?.title, telemetry.inspection?.matchedLocation?.name],
  );

  const handleCloseLightbox = useCallback(() => {
    setLightbox(null);
  }, []);

  const handleSelectNearbyPlace = useCallback(
    (nearby: NearbyPlace) => {
      setLightbox(null);
      const loc = nearbyPlaceToGeoLocation(nearby, {
        parentCountry: telemetry.inspection?.matchedLocation?.country,
        parentCountryCode:
          telemetry.inspection?.matchedLocation?.countryCode ?? placeDetailsState.data?.countryCode,
        parentRegion: telemetry.inspection?.matchedLocation?.region,
        parentName: telemetry.inspection?.matchedLocation?.name ?? placeDetailsState.data?.title,
      });
      handleSelectLocation(loc);
    },
    [
      handleSelectLocation,
      placeDetailsState.data?.countryCode,
      placeDetailsState.data?.title,
      telemetry.inspection?.matchedLocation?.country,
      telemetry.inspection?.matchedLocation?.countryCode,
      telemetry.inspection?.matchedLocation?.name,
      telemetry.inspection?.matchedLocation?.region,
    ],
  );

  const handleSelectSatellite = useCallback((noradId: number, follow = false) => {
    revealSelection();
    setActivePreset(null);
    setLayers((prev) => (prev.satellites ? prev : { ...prev, satellites: true }));
    engineRef.current?.selectSatellite(noradId, follow);
  }, [revealSelection]);

  const handleToggleFollowSatellite = useCallback((noradId: number) => {
    // Following a satellite that is not selected selects it, which turns its layer on (engine/selection.ts).
    setLayers((prev) => (prev.satellites ? prev : { ...prev, satellites: true }));
    engineRef.current?.toggleFollowSatellite(noradId);
  }, []);

  const handleSelectEvent = useCallback((selection: PlanetaryEventSelection) => {
    revealSelection();
    setActivePreset(null);
    const layer = eventLayer(selection);
    setLayers((prev) => (prev[layer] ? prev : { ...prev, [layer]: true }));
    engineRef.current?.selectPlanetaryEvent(selection, true);
  }, [revealSelection]);

  const watchSatellitePassEngine = useCallback(
    (riseMs: number, lat: number, lon: number, scale = 60) => {
      setActivePreset(null);
      setLayers((prev) => (prev.satellites ? prev : { ...prev, satellites: true }));
      engineRef.current?.watchSatellitePass(riseMs, lat, lon, scale);
    },
    [],
  );

  const handleWatchSatellitePass = useCallback(
    (pass: SatellitePass) => {
      if (inspLat === null || inspLon === null) return;
      watchSatellitePassEngine(pass.riseMs, inspLat, inspLon, 60);
      showToast(`Watching ${pass.shortName} pass · 60×`);
    },
    [inspLat, inspLon, showToast, watchSatellitePassEngine],
  );

  const [satellitePassSources, setSatellitePassSources] = useState<readonly SatellitePassSource[] | undefined>(
    undefined,
  );
  const tleKey = telemetry.satellites.map((s) => `${s.noradId}:${s.tleEpochIso}`).join('|');
  useEffect(() => {
    if (!tleKey) return;
    const sources = engineRef.current?.getSatellitePassSources();
    if (sources && sources.length > 0) setSatellitePassSources(sources);
  }, [tleKey]);

  const handleJumpNextSolarEclipse = useCallback((): SolarEclipseInfo | null => {
    const eclipse = engineRef.current?.jumpToNextSolarEclipse() ?? null;
    if (!eclipse) {
      showToast('No later central solar eclipse in range');
      return null;
    }
    setJourney(null);
    setActivePreset(null);
    setLayers((prev) => (prev.moon ? prev : { ...prev, moon: true }));
    const kindLabel = eclipse.kind === 'total' ? 'Total solar eclipse' : 'Annular solar eclipse';
    const eclipseDate = new Date(eclipse.peakMs);
    const dateFmt = getDateTimeFormatter('monthDayYear', 'UTC');
    const dateLabel = dateFmt ? dateFmt.format(eclipseDate) : eclipseDate.toISOString().slice(0, 10);
    showToast(`${kindLabel} · ${dateLabel}`);
    return eclipse;
  }, [showToast]);

  // The debug hook runs these actions the way the HUD does, and checks the drawer's layers against the globe's.
  useLayoutEffect(() => {
    debugAppRef.current = {
      actions: {
        updateLayers: handleUpdateLayers,
        selectSatellite: handleSelectSatellite,
        toggleFollowSatellite: handleToggleFollowSatellite,
        selectPlanetaryEvent: handleSelectEvent,
        applyCameraPreset: handleSelectPreset,
        focusLocation: handleSelectLocation,
        restoreViewState: showSavedView,
        openSharedLink,
        watchSatellitePass: watchSatellitePassEngine,
        jumpToNextSolarEclipse: handleJumpNextSolarEclipse,
      },
      layers,
    };
  });

  const handleHome = useCallback(() => {
    setOverlay('none');
    setSearchOpen(false);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    engineRef.current?.clearSelection();
    handleSelectPreset('orbital');
  }, [handleSelectPreset]);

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

  const handleScrubMeasurement = useCallback((fraction: number | null) => {
    engineRef.current?.setMeasurementCursor(fraction);
  }, []);

  const handleShareView = useCallback(() => {
    const state = engineRef.current?.getSharedState();
    if (!state) return;
    window.history.replaceState(null, '', formatShareLink(state));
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

  const handleCloseOverlaySilent = useCallback(() => closeOverlay(false), [closeOverlay]);
  const handleCloseOverlayRestoreFocus = useCallback(() => closeOverlay(true), [closeOverlay]);
  const handleToggleWeatherUnit = useCallback(() => setWeatherUnit((u) => (u === 'C' ? 'F' : 'C')), []);
  const handleClearMeasurement = useCallback(() => engineRef.current?.clearMeasurement(), []);
  const handleRestartMeasurement = useCallback(() => engineRef.current?.startMeasurement(), []);
  const handleClearSelection = useCallback(() => engineRef.current?.clearSelection(), []);
  const handleZoomCloser = useCallback(() => engineRef.current?.zoomCloserToInspection(), []);
  const handleToggleTimeOverlay = useCallback(() => handleToggleOverlay('time'), [handleToggleOverlay]);
  const handleSetLiveUtc = useCallback(() => engineRef.current?.setLiveUtc(), []);
  const handleTogglePlay = useCallback(
    () => engineRef.current?.setPlaying(!telemetry.isPlaying),
    [telemetry.isPlaying],
  );
  const handleSetTimeScale = useCallback((scale: number) => engineRef.current?.setTimeScale(scale), []);
  const handleScrubDateMs = useCallback((ms: number) => engineRef.current?.setSimulationDate(ms), []);

  const exploreProps = useMemo(
    () => ({
      saved: savedPlaces,
      onVisit: visitSavedPlace,
      onRemove: handleRemoveSaved,
      onJourney: handleJourney,
    }),
    [savedPlaces, visitSavedPlace, handleRemoveSaved, handleJourney],
  );

  const bookmarkProp = useMemo(
    () =>
      inspectedPlace
        ? { saved: isSaved, onToggle: () => handleSave(inspectedPlace, !isSaved) }
        : undefined,
    [inspectedPlace, isSaved, handleSave],
  );

  const journeyPlaceBody = useMemo(
    () =>
      journeyPosition && selectedPlaceId === currentStop ? (
        <JourneyGuide position={journeyPosition} onJourney={handleJourney} />
      ) : null,
    [journeyPosition, selectedPlaceId, currentStop, handleJourney],
  );

  const timeExpanded = overlay === 'time';
  const timeDeckDateMs = Math.floor(telemetry.simulationDateMs / 1000) * 1000;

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
        className={`hud-layer${zenMode ? ' is-zen' : ''}${telemetry.isMeasuring ? ' is-measuring' : ''}`}
        aria-hidden={hudInert}
        inert={hudInert}
      >
        <TopBar
          activePreset={activePreset}
          overlay={overlay}
          hasMeasurement={hasMeasurement}
          searchOpen={searchOpen}
          disabled={hudInert}
          onSearchOpenChange={setSearchOpen}
          onToggleOverlay={handleToggleOverlay}
          onCloseOverlay={handleCloseOverlaySilent}
          onHome={handleHome}
          onSelectPreset={handleSelectPreset}
          onSelectLocation={handleSelectLocation}
          onSelectSatellite={handleSelectSatellite}
          onToggleMeasure={handleToggleMeasure}
          onShareView={handleShareView}
          onCaptureSnapshot={handleCaptureSnapshot}
          onEnterZenMode={enterZenMode}
        />

        {drawerOpen && (
          <ControlDrawer
            layers={layers}
            telemetry={telemetry}
            explore={exploreProps}
            onUpdateLayers={handleUpdateLayers}
            onSelectSatellite={handleSelectSatellite}
            onSelectEvent={handleSelectEvent}
            onClose={handleCloseOverlayRestoreFocus}
          />
        )}

        {showInspector && (hasSelection || hasMeasurement) && (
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
            onToggleWeatherUnit={handleToggleWeatherUnit}
            onStartMeasureFrom={handleStartMeasureFrom}
            onClearMeasurement={handleClearMeasurement}
            onRestartMeasurement={handleRestartMeasurement}
            onScrubMeasurement={handleScrubMeasurement}
            onClose={handleClearSelection}
            onZoomCloser={handleZoomCloser}
            onToggleFollowSatellite={handleToggleFollowSatellite}
            placeSelectionKey={placeDetailsState.key}
            bookmark={bookmarkProp}
            placeBody={journeyPlaceBody}
            placeDetails={placeDetailsState.data}
            placeDetailsLoading={placeDetailsState.loading}
            simulationDateMs={telemetry.inspection ? telemetry.simulationDateMs : undefined}
            isLiveUtc={telemetry.inspection ? telemetry.isLiveUtc : undefined}
            satellitePassSources={satellitePassSources}
            onWatchSatellitePass={handleWatchSatellitePass}
            onOpenLightbox={handleOpenLightbox}
            onSelectNearbyPlace={handleSelectNearbyPlace}
          />
        )}

        {telemetry.isMeasuring && (
          <div id="measure-banner" className="measure-banner glass-panel hud-interactive" role="status">
            <span className="measure-banner-dot" aria-hidden="true" />
            <span className="measure-banner-text">
              <strong>Measure</strong>
              <span>
                {telemetry.measurement ? 'Click a second point' : 'Click Earth to drop point A'}
              </span>
            </span>
            <button
              id="measure-banner-cancel-btn"
              type="button"
              className="measure-banner-cancel"
              onClick={handleClearMeasurement}
            >
              Cancel <kbd className="mono">Esc</kbd>
            </button>
          </div>
        )}

        <TimeDeck
          simulationDateMs={timeDeckDateMs}
          isLiveUtc={telemetry.isLiveUtc}
          isPlaying={telemetry.isPlaying}
          timeScale={telemetry.timeScale}
          subsolarLat={timeExpanded ? Math.round(telemetry.subsolarLat * 10) / 10 : 0}
          subsolarLon={timeExpanded ? Math.round(telemetry.subsolarLon * 10) / 10 : 0}
          expanded={timeExpanded}
          onToggleExpanded={handleToggleTimeOverlay}
          onSetLiveUtc={handleSetLiveUtc}
          onTogglePlay={handleTogglePlay}
          onSetTimeScale={handleSetTimeScale}
          onScrubDateMs={handleScrubDateMs}
          onJumpNextEclipse={handleJumpNextSolarEclipse}
        />
      </div>

      {lightbox && (
        <PhotoLightbox
          photos={lightbox.photos}
          initialIndex={lightbox.index}
          placeTitle={lightbox.placeTitle}
          openerElement={lightbox.openerEl}
          onClose={handleCloseLightbox}
        />
      )}
    </main>
  );
}

export default App;
