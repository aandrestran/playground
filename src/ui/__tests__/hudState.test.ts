import { readFileSync } from 'node:fs';
import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LAYERS } from '@/engine/settings';
import type {
  LiveEarthquake,
  LiveNaturalEvent,
  PlanetaryEventSelection,
  SatelliteTelemetry,
  TelemetrySnapshot,
} from '@/types/terra';
import { ControlDrawer } from '@/ui/ControlDrawer';
import { ElevationProfileChart } from '@/ui/ElevationProfileChart';
import { ExplorePanel, JourneyGuide } from '@/ui/explore/ExplorePanel';
import {
  dismissOnOutsidePointer,
  isMobileViewport,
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
  type EscapeContext,
} from '@/ui/hudState';
import { InspectorCard } from '@/ui/InspectorCard';
import { LoadingCurtain } from '@/ui/LoadingCurtain';
import { PhotoLightbox } from '@/ui/PhotoLightbox';
import { PlaceDetailsPanel } from '@/ui/place/PlaceDetailsPanel';
import { TimeDeck } from '@/ui/TimeDeck';
import { TopBar } from '@/ui/TopBar';

const ALL: ActiveHudOverlay[] = ['none', 'views', 'layers', 'tools', 'time'];

describe('toggleOverlay (mutual exclusion)', () => {
  it('opens the requested overlay from none', () => {
    expect(toggleOverlay('none', 'views')).toBe('views');
    expect(toggleOverlay('none', 'layers')).toBe('layers');
    expect(toggleOverlay('none', 'tools')).toBe('tools');
    expect(toggleOverlay('none', 'time')).toBe('time');
  });

  it('closes the overlay when its own trigger is pressed again', () => {
    expect(toggleOverlay('views', 'views')).toBe('none');
    expect(toggleOverlay('layers', 'layers')).toBe('none');
    expect(toggleOverlay('tools', 'tools')).toBe('none');
    expect(toggleOverlay('time', 'time')).toBe('none');
  });

  it('replaces any other open overlay so only one is ever open', () => {
    expect(toggleOverlay('views', 'tools')).toBe('tools');
    expect(toggleOverlay('tools', 'layers')).toBe('layers');
    expect(toggleOverlay('layers', 'time')).toBe('time');
    expect(toggleOverlay('time', 'views')).toBe('views');
  });
});

describe('transient vs persistent overlays', () => {
  it('classifies popovers as transient and the drawer as persistent', () => {
    expect(isTransientOverlay('views')).toBe(true);
    expect(isTransientOverlay('tools')).toBe(true);
    expect(isTransientOverlay('time')).toBe(true);
    expect(isTransientOverlay('layers')).toBe(false);
    expect(isTransientOverlay('none')).toBe(false);
  });

  it('dismisses transient popovers on outside / canvas pointer-down', () => {
    expect(dismissOnOutsidePointer('views', false)).toBe('none');
    expect(dismissOnOutsidePointer('tools', false)).toBe('none');
    expect(dismissOnOutsidePointer('time', false)).toBe('none');
  });

  it('keeps the drawer open on outside clicks and ignores inside clicks', () => {
    expect(dismissOnOutsidePointer('layers', false)).toBe('layers');
    expect(dismissOnOutsidePointer('none', false)).toBe('none');
    for (const o of ALL) expect(dismissOnOutsidePointer(o, true)).toBe(o);
  });

  it('closes transient popovers when search opens on wide viewports, keeping the drawer', () => {
    expect(overlayAfterSearchOpened('views')).toBe('none');
    expect(overlayAfterSearchOpened('tools')).toBe('none');
    expect(overlayAfterSearchOpened('time')).toBe('none');
    expect(overlayAfterSearchOpened('layers')).toBe('layers');
    expect(overlayAfterSearchOpened('none')).toBe('none');
    for (const w of [1440, 1280, 1025]) {
      expect(overlayAfterSearchOpened('layers', w)).toBe('layers');
      expect(overlayAfterSearchOpened('views', w)).toBe('none');
    }
  });

  it('also dismisses the drawer when search opens on narrow/mobile viewports (≤1024px)', () => {
    for (const w of [1024, 800, 768, 390, 375]) {
      for (const o of ALL) {
        expect(overlayAfterSearchOpened(o, w)).toBe('none');
      }
    }
  });
});

describe('viewport breakpoints', () => {
  it('treats ≤1024px as narrow and ≤768px as mobile', () => {
    expect(isNarrowViewport(1440)).toBe(false);
    expect(isNarrowViewport(1280)).toBe(false);
    expect(isNarrowViewport(1025)).toBe(false);
    expect(isNarrowViewport(1024)).toBe(true);
    expect(isNarrowViewport(390)).toBe(true);
    expect(isMobileViewport(769)).toBe(false);
    expect(isMobileViewport(768)).toBe(true);
    expect(isMobileViewport(375)).toBe(true);
  });
});

describe('Drawer ↔ Inspector exclusion', () => {
  it('shows drawer and inspector together on wide viewports (≥1200px)', () => {
    for (const w of [1440, 1280, 1200]) {
      for (const overlay of ALL) {
        expect(shouldShowInspector({ overlay, viewportWidth: w, searchOpen: false })).toBe(true);
      }
    }
  });

  it('hides the inspector when the time popover is open on intermediate widths (1025–1199px)', () => {
    for (const w of [1025, 1100, 1199]) {
      expect(shouldShowInspector({ overlay: 'time', viewportWidth: w, searchOpen: false })).toBe(false);
      for (const overlay of ['none', 'views', 'layers', 'tools'] as const) {
        expect(shouldShowInspector({ overlay, viewportWidth: w, searchOpen: false })).toBe(true);
      }
    }
  });

  it('hides the inspector behind the drawer or time popover at ≤1024px', () => {
    const w = 1024;
    expect(shouldShowInspector({ overlay: 'layers', viewportWidth: w, searchOpen: false })).toBe(false);
    expect(shouldShowInspector({ overlay: 'time', viewportWidth: w, searchOpen: false })).toBe(false);
    expect(shouldShowInspector({ overlay: 'views', viewportWidth: w, searchOpen: false })).toBe(true);
    expect(shouldShowInspector({ overlay: 'tools', viewportWidth: w, searchOpen: false })).toBe(true);
    expect(shouldShowInspector({ overlay: 'none', viewportWidth: w, searchOpen: false })).toBe(true);
  });

  it('lets any overlay take precedence over the mobile bottom sheet', () => {
    for (const w of [390, 375]) {
      expect(shouldShowInspector({ overlay: 'none', viewportWidth: w, searchOpen: false })).toBe(true);
      for (const overlay of ['views', 'layers', 'tools', 'time'] as const) {
        expect(shouldShowInspector({ overlay, viewportWidth: w, searchOpen: false })).toBe(false);
      }
    }
  });

  it('hides the inspector while the search dropdown occupies its docked slot', () => {
    for (const w of [1440, 1024, 390]) {
      expect(shouldShowInspector({ overlay: 'none', viewportWidth: w, searchOpen: true })).toBe(false);
    }
  });

  it('closes the drawer / time popover when a new selection arrives on narrow viewports', () => {
    expect(overlayAfterSelection('layers', 1024)).toBe('none');
    expect(overlayAfterSelection('time', 1024)).toBe('none');
    expect(overlayAfterSelection('views', 1024)).toBe('views');
    expect(overlayAfterSelection('views', 390)).toBe('none');
    expect(overlayAfterSelection('tools', 375)).toBe('none');
    expect(overlayAfterSelection('none', 390)).toBe('none');
  });

  it('closes the time popover when a new selection arrives on intermediate widths (1025–1199px)', () => {
    for (const w of [1025, 1100, 1199]) {
      const overlay = overlayAfterSelection('time', w);
      expect(overlay).toBe('none');
      expect(shouldShowInspector({ overlay, viewportWidth: w, searchOpen: false })).toBe(true);
      for (const o of ['none', 'views', 'layers', 'tools'] as const) {
        expect(overlayAfterSelection(o, w)).toBe(o);
      }
    }
    expect(overlayAfterSelection('time', 1200)).toBe('time');
  });

  it('never changes the overlay on wide viewports when a selection arrives', () => {
    for (const o of ALL) expect(overlayAfterSelection(o, 1440)).toBe(o);
  });
});

describe('Escape cascade', () => {
  const base: EscapeContext = {
    zenMode: false,
    lightboxOpen: false,
    searchOpen: false,
    overlay: 'none',
    hasMeasurement: false,
    hasSelection: false,
  };

  it('does nothing when nothing is open', () => {
    expect(resolveEscapeAction(base)).toBe('none');
  });

  it('follows Lightbox → Zen → Search → Overlay → Measure → Selection', () => {
    const everything: EscapeContext = {
      zenMode: true,
      lightboxOpen: true,
      searchOpen: true,
      overlay: 'layers',
      hasMeasurement: true,
      hasSelection: true,
    };
    expect(resolveEscapeAction(everything)).toBe('close-lightbox');
    expect(resolveEscapeAction({ ...everything, lightboxOpen: false })).toBe('exit-zen');
    expect(resolveEscapeAction({ ...everything, lightboxOpen: false, zenMode: false })).toBe('close-search');
    expect(
      resolveEscapeAction({ ...everything, lightboxOpen: false, zenMode: false, searchOpen: false }),
    ).toBe('close-overlay');
    expect(
      resolveEscapeAction({
        ...everything,
        lightboxOpen: false,
        zenMode: false,
        searchOpen: false,
        overlay: 'none',
      }),
    ).toBe('cancel-measure');
    expect(resolveEscapeAction({ ...base, hasSelection: true })).toBe('clear-selection');
  });

  it('closes every overlay kind before cancelling measurement', () => {
    for (const overlay of ['views', 'layers', 'tools', 'time'] as const) {
      expect(resolveEscapeAction({ ...base, overlay, hasMeasurement: true })).toBe('close-overlay');
    }
  });

  it('treats lightboxOpen as optional', () => {
    const { lightboxOpen: _ignored, ...withoutLightbox } = base;
    void _ignored;
    expect(resolveEscapeAction({ ...withoutLightbox, searchOpen: true })).toBe('close-search');
  });

  it('peels exactly one layer per press when simulated end-to-end', () => {
    let ctx: EscapeContext = {
      zenMode: true,
      lightboxOpen: true,
      searchOpen: false,
      overlay: 'tools',
      hasMeasurement: true,
      hasSelection: true,
    };
    const actions: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const action = resolveEscapeAction(ctx);
      actions.push(action);
      if (action === 'close-lightbox') ctx = { ...ctx, lightboxOpen: false };
      else if (action === 'exit-zen') ctx = { ...ctx, zenMode: false };
      else if (action === 'close-overlay') ctx = { ...ctx, overlay: 'none' };
      else if (action === 'cancel-measure') ctx = { ...ctx, hasMeasurement: false };
      else if (action === 'clear-selection') ctx = { ...ctx, hasSelection: false };
    }
    expect(actions).toEqual([
      'close-lightbox',
      'exit-zen',
      'close-overlay',
      'cancel-measure',
      'clear-selection',
      'none',
      'none',
    ]);
  });
});

describe('DOM contract helpers', () => {
  it('maps overlays to canonical trigger ids', () => {
    expect(OVERLAY_TRIGGER_IDS).toEqual({
      views: 'views-menu-btn',
      layers: 'toggle-controls-btn',
      tools: 'tools-menu-btn',
      time: 'time-expand-btn',
    });
  });

  it('groups the action-pill overlays under one outside-click root', () => {
    expect(OVERLAY_ROOTS.views).toBe(OVERLAY_ROOTS.tools);
    expect(OVERLAY_ROOTS.views).toBe(OVERLAY_ROOTS.layers);
    expect(OVERLAY_ROOTS.time).not.toBe(OVERLAY_ROOTS.views);
  });
});

describe('HUD memoization and prop stability under 10 Hz telemetry updates', () => {
  it('wraps hot HUD subtrees in React.memo and renders memoized components cleanly', () => {
    const REACT_MEMO_TYPE = Symbol.for('react.memo');
    const memoizedComponents: Array<[string, unknown]> = [
      ['LoadingCurtain', LoadingCurtain],
      ['TopBar', TopBar],
      ['PhotoLightbox', PhotoLightbox],
      ['ElevationProfileChart', ElevationProfileChart],
      ['ExplorePanel', ExplorePanel],
      ['JourneyGuide', JourneyGuide],
      ['TimeDeck', TimeDeck],
      ['InspectorCard', InspectorCard],
      ['PlaceDetailsPanel', PlaceDetailsPanel],
    ];
    for (const [name, Component] of memoizedComponents) {
      expect(
        (Component as { $$typeof?: symbol }).$$typeof,
        `${name} should be wrapped in React.memo`,
      ).toBe(REACT_MEMO_TYPE);
    }

    const curtainHtml = renderToStaticMarkup(
      createElement(LoadingCurtain, {
        progress: { loaded: 9, total: 9, percent: 100, currentAsset: 'Ready', ready: true },
      }),
    );
    expect(curtainHtml).toContain('loading-curtain');
    expect(curtainHtml).toContain('100%');

    const timeHtml = renderToStaticMarkup(
      createElement(TimeDeck, {
        simulationDateMs: Date.parse('2026-03-20T12:00:00Z'),
        isLiveUtc: false,
        isPlaying: false,
        timeScale: 1,
        subsolarLat: 0,
        subsolarLon: 0,
        expanded: false,
        onToggleExpanded: () => {},
        onSetLiveUtc: () => {},
        onTogglePlay: () => {},
        onSetTimeScale: () => {},
        onScrubDateMs: () => {},
      }),
    );
    expect(timeHtml).toContain('id="utc-clock"');
    expect(timeHtml).toContain('2026-03-20');
  });

  it('passes stable props from App.tsx to memoized HUD components without inline functions, objects, or JSX', () => {
    const source = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
    const sf = ts.createSourceFile('src/App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const memoizedTags = new Set([
      'TopBar',
      'ControlDrawer',
      'InspectorCard',
      'TimeDeck',
      'PhotoLightbox',
      'LoadingCurtain',
    ]);

    const unstable: string[] = [];
    const checkExpr = (expr: ts.Expression, tag: string, propName: string): void => {
      if (ts.isParenthesizedExpression(expr)) {
        checkExpr(expr.expression, tag, propName);
        return;
      }
      if (ts.isConditionalExpression(expr)) {
        checkExpr(expr.whenTrue, tag, propName);
        checkExpr(expr.whenFalse, tag, propName);
        return;
      }
      if (ts.isBinaryExpression(expr)) {
        checkExpr(expr.left, tag, propName);
        checkExpr(expr.right, tag, propName);
        return;
      }
      if (
        ts.isArrowFunction(expr) ||
        ts.isFunctionExpression(expr) ||
        ts.isObjectLiteralExpression(expr) ||
        ts.isJsxElement(expr) ||
        ts.isJsxSelfClosingElement(expr) ||
        ts.isJsxFragment(expr)
      ) {
        const line = sf.getLineAndCharacterOfPosition(expr.getStart(sf)).line + 1;
        unstable.push(`src/App.tsx:${line} <${tag} ${propName}={...}>`);
      }
    };

    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sf);
        if (memoizedTags.has(tag)) {
          for (const prop of node.attributes.properties) {
            if (!ts.isJsxAttribute(prop) || !prop.initializer || !ts.isJsxExpression(prop.initializer)) continue;
            if (!prop.initializer.expression) continue;
            checkExpr(prop.initializer.expression, tag, prop.name.getText(sf));
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);

    expect(
      unstable,
      'Stabilize props with useCallback/useMemo in src/App.tsx so React.memo prevents 10 Hz HUD re-renders',
    ).toEqual([]);
  });

  it('keeps memoized InspectorCard earthquake relative ages updating on wall-clock ticks without prop changes', async () => {
    const startMs = Date.parse('2026-03-20T12:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const env = installMiniDom();
    const quakeSelection: PlanetaryEventSelection = {
      kind: 'earthquake',
      event: makeSampleEarthquake(startMs),
    };
    const noop = () => {};
    const baseProps = {
      inspection: null,
      selectedSatellite: null,
      selectedEvent: quakeSelection,
      measurement: null,
      isMeasuring: false,
      isFollowingSatellite: false,
      weather: null,
      weatherLoading: false,
      weatherUnit: 'C' as const,
      onToggleWeatherUnit: noop,
      onStartMeasureFrom: noop,
      onClearMeasurement: noop,
      onRestartMeasurement: noop,
      onClose: noop,
      onZoomCloser: noop,
      onToggleFollowSatellite: noop,
    };

    try {
      await env.render(createElement(InspectorCard, baseProps));
      expect(env.text()).toContain('0m ago');

      // Five minutes pass with identical props (memo skips parent updates).
      await act(async () => {
        vi.advanceTimersByTime(5 * 60_000);
      });
      expect(env.text()).toContain('5m ago');
      expect(env.text()).not.toContain('0m ago');
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      // Another hour passes -> formats hours + minutes accurately.
      await act(async () => {
        vi.advanceTimersByTime(60 * 60_000);
      });
      expect(env.text()).toContain('1h 5m ago');

      // Switching to measurement mode stops the wall-clock interval.
      await env.render(createElement(InspectorCard, { ...baseProps, isMeasuring: true }));
      expect(vi.getTimerCount()).toBe(0);

      // Advancing while paused, then returning to the earthquake card immediately reflects live wall time.
      vi.advanceTimersByTime(2 * 60_000);
      await env.render(createElement(InspectorCard, baseProps));
      expect(env.text()).toContain('1h 7m ago');
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      await env.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await env.cleanup();
      vi.useRealTimers();
    }
  });

  it('keeps memoized ControlDrawer EventsTabContent earthquake ages updating without feed refreshes', async () => {
    const startMs = Date.parse('2026-03-20T12:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const env = installMiniDom();
    const quake = makeSampleEarthquake(startMs);
    const volcano: LiveNaturalEvent = {
      id: 'eonet-etna',
      category: 'volcanoes',
      title: 'Mount Etna Eruption',
      lat: 37.75,
      lon: 14.99,
      dateIso: '2026-03-20T10:00:00Z',
      sourceUrl: 'https://eonet.gsfc.nasa.gov/api/v3/events/eonet-etna',
    };
    const telemetry = makeSampleTelemetry(startMs, [quake], [volcano]);
    const noop = () => {};
    const explore = { saved: [], onVisit: noop, onRemove: noop, onJourney: noop };
    const drawerProps = {
      layers: DEFAULT_LAYERS,
      explore,
      telemetry,
      onUpdateLayers: noop,
      onSelectSatellite: noop,
      onSelectEvent: noop,
      onClose: noop,
    };

    try {
      await env.render(createElement(ControlDrawer, drawerProps));
      // Layers tab is open initially: no earthquake age interval should run yet.
      expect(vi.getTimerCount()).toBe(0);

      await env.clickById('tab-events');
      expect(env.text()).toContain('0m ago');

      // Five minutes pass between 10-minute USGS feed refreshes with no prop changes.
      await act(async () => {
        vi.advanceTimersByTime(5 * 60_000);
      });
      expect(env.text()).toContain('5m ago');
      expect(env.text()).not.toContain('0m ago');
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      // Re-rendering ControlDrawer with 10 Hz telemetry churn (same feed refs) still keeps ages updating.
      await env.render(
        createElement(ControlDrawer, {
          ...drawerProps,
          telemetry: { ...telemetry, fps: 59, cameraAltitudeKm: 11_950 },
        }),
      );
      await act(async () => {
        vi.advanceTimersByTime(2 * 60_000);
      });
      expect(env.text()).toContain('7m ago');

      // Filtering to volcanoes hides earthquakes and stops the wall-clock timer.
      await env.clickById('event-filter-volcanoes');
      expect(vi.getTimerCount()).toBe(0);

      // Returning to quakes after 3 minutes immediately renders the fresh wall-clock age.
      vi.advanceTimersByTime(3 * 60_000);
      await env.clickById('event-filter-quakes');
      expect(env.text()).toContain('10m ago');
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      await env.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await env.cleanup();
      vi.useRealTimers();
    }
  });
});

describe('Satellite card', () => {
  const satelliteCard = (position: Pick<SatelliteTelemetry, 'lat' | 'lon' | 'isRough'>): string => {
    const noop = () => {};
    return renderToStaticMarkup(
      createElement(InspectorCard, {
        inspection: null,
        selectedSatellite: {
          noradId: 25544,
          name: 'International Space Station (ISS)',
          shortName: 'ISS',
          agency: 'NASA',
          regime: 'LEO',
          color: '#38bdf8',
          description: '',
          altitudeKm: 421.5,
          velocityKms: 7.66,
          periodMin: 92.9,
          inclinationDeg: 51.6,
          inSunlight: true,
          tleSource: 'live',
          tleEpochIso: '2026-12-31T12:07:17.243Z',
          ...position,
        },
        selectedEvent: null,
        measurement: null,
        isMeasuring: false,
        isFollowingSatellite: false,
        weather: null,
        weatherLoading: false,
        weatherUnit: 'C',
        onToggleWeatherUnit: noop,
        onStartMeasureFrom: noop,
        onClearMeasurement: noop,
        onRestartMeasurement: noop,
        onClose: noop,
        onZoomCloser: noop,
        onToggleFollowSatellite: noop,
      }),
    );
  };

  it('gives an exact position near the date of its orbit data, and far from it a rounded one marked as rough', () => {
    const near = satelliteCard({ lat: -0.62, lon: -114.69, isRough: false });
    expect(near).toContain('0.62° S, 114.69° W');
    expect(near).not.toContain('guess');

    const far = satelliteCard({ lat: -0.62, lon: -114.69, isRough: true });
    expect(far).toContain('≈ 1° S, 115° W');
    expect(far).toContain('Only a guess: orbit data from 2026-12-31');
  });
});

function makeSampleEarthquake(timeMs: number): LiveEarthquake {
  return {
    id: 'us7000test',
    mag: 5.4,
    depthKm: 18.2,
    lat: 35.68,
    lon: 139.65,
    place: 'Near the East Coast of Honshu, Japan',
    timeMs,
    tsunami: false,
    url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000test',
  };
}

function makeSampleTelemetry(
  simulationDateMs: number,
  earthquakes: LiveEarthquake[],
  naturalEvents: LiveNaturalEvent[],
): TelemetrySnapshot {
  return {
    simulationDateMs,
    isLiveUtc: true,
    isPlaying: true,
    timeScale: 1,
    subsolarLat: 0,
    subsolarLon: 0,
    sunDeclinationDeg: 0,
    moonPhaseFraction: 0.5,
    moonPhaseName: 'First Quarter',
    moonDistanceKm: 384_400,
    cameraAltitudeKm: 12_000,
    fps: 60,
    maxTextureSize: 4096,
    satellites: [],
    selectedSatelliteId: null,
    followingSatelliteId: null,
    inspection: null,
    selectedEvent: null,
    earthquakes: { status: 'live', items: earthquakes },
    naturalEvents: { status: 'live', items: naturalEvents },
    measurement: null,
    isMeasuring: false,
    tleSyncStatus: 'cached',
    cloudSyncStatus: 'cached',
    cloudSourceLabel: 'NASA Mosaic',
    auroraSyncStatus: 'cached',
    kpIndex: 2.3,
    geomagneticScale: 'G0 Quiet',
    auroraMaxProb: 15,
    auroraObservationIso: null,
  };
}

interface MiniEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented: boolean;
  target: MiniNode;
  currentTarget: MiniNode | null;
  eventPhase: number;
  timeStamp: number;
  isTrusted: boolean;
  button: number;
  buttons: number;
  detail: number;
  propagationStopped: boolean;
  immediatePropagationStopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
  stopImmediatePropagation: () => void;
  composedPath: () => MiniNode[];
}

class MiniNode {
  readonly nodeType: number;
  readonly nodeName: string;
  ownerDocument: MiniDocument | null;
  parentNode: MiniNode | null = null;
  readonly childNodes: MiniNode[] = [];
  private readonly listeners = new Map<string, Array<{ fn: (ev: MiniEvent) => void; capture: boolean }>>();

  constructor(nodeType: number, nodeName: string, ownerDocument: MiniDocument | null) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): MiniNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get previousSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
  }

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
    if (value && this.ownerDocument) {
      this.appendChild(this.ownerDocument.createTextNode(value));
    }
  }

  appendChild<T extends MiniNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends MiniNode>(child: T, ref: MiniNode | null): T {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) return this.appendChild(child);
    child.parentNode = this;
    this.childNodes.splice(idx, 0, child);
    return child;
  }

  removeChild<T extends MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  contains(other: MiniNode | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  addEventListener(
    type: string,
    fn: (ev: MiniEvent) => void,
    options?: boolean | { capture?: boolean },
  ): void {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    if (!list.some((entry) => entry.fn === fn && entry.capture === capture)) {
      list.push({ fn, capture });
      this.listeners.set(type, list);
    }
  }

  removeEventListener(
    type: string,
    fn: (ev: MiniEvent) => void,
    options?: boolean | { capture?: boolean },
  ): void {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.findIndex((entry) => entry.fn === fn && entry.capture === capture);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(event: MiniEvent): boolean {
    const path: MiniNode[] = [];
    let cur: MiniNode | null = this;
    while (cur) {
      path.push(cur);
      cur = cur.parentNode;
    }
    if (this.ownerDocument && path[path.length - 1] !== this.ownerDocument) {
      path.push(this.ownerDocument);
    }
    event.composedPath = () => path;

    const invoke = (node: MiniNode, capture: boolean): void => {
      const list = node.listeners.get(event.type);
      if (!list) return;
      event.currentTarget = node;
      for (const entry of [...list]) {
        if (event.immediatePropagationStopped) break;
        if (entry.capture === capture) entry.fn(event);
      }
    };

    for (let i = path.length - 1; i >= 0 && !event.propagationStopped; i--) {
      event.eventPhase = i === 0 ? 2 : 1;
      invoke(path[i], true);
    }
    for (let i = 0; i < path.length && !event.propagationStopped; i++) {
      if (i > 0 && !event.bubbles) break;
      event.eventPhase = i === 0 ? 2 : 3;
      invoke(path[i], false);
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

class MiniText extends MiniNode {
  private value: string;

  constructor(value: string, ownerDocument: MiniDocument) {
    super(3, '#text', ownerDocument);
    this.value = value;
  }

  get nodeValue(): string {
    return this.value;
  }

  set nodeValue(next: string) {
    this.value = next;
  }

  get data(): string {
    return this.value;
  }

  set data(next: string) {
    this.value = next;
  }

  override get textContent(): string {
    return this.value;
  }

  override set textContent(next: string) {
    this.value = next;
  }
}

class MiniComment extends MiniNode {
  nodeValue: string;

  constructor(value: string, ownerDocument: MiniDocument) {
    super(8, '#comment', ownerDocument);
    this.nodeValue = value;
  }

  override get textContent(): string {
    return '';
  }
}

class MiniElement extends MiniNode {
  readonly tagName: string;
  readonly namespaceURI: string;
  private readonly attrs = new Map<string, string>();
  readonly style: Record<string, unknown> = {
    setProperty(name: string, value: string) {
      this[name] = value;
    },
    removeProperty(name: string) {
      delete this[name];
    },
  };

  constructor(tagName: string, namespaceURI: string, ownerDocument: MiniDocument) {
    super(1, tagName, ownerDocument);
    this.tagName = tagName;
    this.namespaceURI = namespaceURI;
  }

  get id(): string {
    return this.attrs.get('id') ?? '';
  }

  set id(value: string) {
    this.attrs.set('id', String(value));
  }

  get className(): string {
    return this.attrs.get('class') ?? '';
  }

  set className(value: string) {
    this.attrs.set('class', String(value));
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, String(value));
  }

  setAttributeNS(_ns: string | null, name: string, value: string): void {
    this.attrs.set(name, String(value));
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  focus(): void {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  blur(): void {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
}

class MiniDocument extends MiniNode {
  defaultView: Record<string, unknown> | null = null;
  readonly documentElement: MiniElement;
  readonly body: MiniElement;
  activeElement: MiniElement;

  constructor() {
    super(9, '#document', null);
    this.documentElement = this.createElement('html');
    this.body = this.createElement('body');
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.activeElement = this.body;
  }

  createElement(tag: string): MiniElement {
    return new MiniElement(tag.toUpperCase(), 'http://www.w3.org/1999/xhtml', this);
  }

  createElementNS(ns: string, tag: string): MiniElement {
    return new MiniElement(tag, ns, this);
  }

  createTextNode(text: string): MiniText {
    return new MiniText(text, this);
  }

  createComment(text: string): MiniComment {
    return new MiniComment(text, this);
  }
}

function findElementById(root: MiniNode, id: string): MiniElement | null {
  if (root instanceof MiniElement && root.id === id) return root;
  for (const child of root.childNodes) {
    const found = findElementById(child, id);
    if (found) return found;
  }
  return null;
}

function installMiniDom() {
  const doc = new MiniDocument();
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const win: Record<string, unknown> = {
    document: doc,
    Node: MiniNode,
    Element: MiniElement,
    HTMLElement: MiniElement,
    HTMLIFrameElement: class MiniIFrameElement extends MiniElement {},
    SVGElement: MiniElement,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  doc.defaultView = win;

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'Node',
    'Element',
    'HTMLElement',
    'SVGElement',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) saved.set(key, Object.getOwnPropertyDescriptor(g, key));

  const setGlobal = (key: string, value: unknown) => {
    Object.defineProperty(g, key, { value, writable: true, configurable: true });
  };
  setGlobal('window', win);
  setGlobal('document', doc);
  setGlobal('Node', MiniNode);
  setGlobal('Element', MiniElement);
  setGlobal('HTMLElement', MiniElement);
  setGlobal('SVGElement', MiniElement);
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  let root: ReturnType<typeof createRoot> | null = createRoot(container as unknown as HTMLElement);

  const render = async (element: ReactElement): Promise<void> => {
    if (!root) throw new Error('MiniDOM root already unmounted');
    await act(async () => {
      root?.render(element);
    });
  };

  const clickById = async (id: string): Promise<void> => {
    const target = findElementById(container, id);
    if (!target) throw new Error(`Element #${id} not found`);
    await act(async () => {
      const event: MiniEvent = {
        type: 'click',
        bubbles: true,
        cancelable: true,
        defaultPrevented: false,
        target,
        currentTarget: null,
        eventPhase: 0,
        timeStamp: Date.now(),
        isTrusted: true,
        button: 0,
        buttons: 1,
        detail: 1,
        propagationStopped: false,
        immediatePropagationStopped: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          this.propagationStopped = true;
        },
        stopImmediatePropagation() {
          this.propagationStopped = true;
          this.immediatePropagationStopped = true;
        },
        composedPath: () => [],
      };
      target.dispatchEvent(event);
    });
  };

  const unmount = async (): Promise<void> => {
    if (!root) return;
    const current = root;
    root = null;
    await act(async () => {
      current.unmount();
    });
  };

  const cleanup = async (): Promise<void> => {
    try {
      await unmount();
    } finally {
      for (const key of keys) {
        const desc = saved.get(key);
        if (desc) Object.defineProperty(g, key, desc);
        else delete g[key];
      }
    }
  };

  return {
    render,
    clickById,
    unmount,
    cleanup,
    text: () => container.textContent,
  };
}

