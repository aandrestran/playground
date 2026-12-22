import { describe, expect, it } from 'vitest';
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
