/**
 * Pure HUD coordination state machine (no React / DOM dependencies).
 *
 * TERRA's simplified HUD has exactly one "active overlay" at a time:
 *  - `views`  → camera preset popover (top-right action pill)
 *  - `layers` → ControlDrawer (progressive-disclosure side panel)
 *  - `tools`  → measure / share / snapshot / zen popover (top-right action pill)
 *  - `time`   → upward time popover above the bottom time pill
 *
 * Everything here is deterministic so the rules (mutual exclusion, click-outside
 * dismissal, narrow-viewport Drawer↔Inspector exclusion and the Escape cascade)
 * can be unit-tested without a browser.
 */

export type ActiveHudOverlay = 'none' | 'views' | 'layers' | 'tools' | 'time';

/** Viewports at or below this width cannot fit the drawer and the inspector side by side. */
export const NARROW_VIEWPORT_MAX_PX = 1024;
/** Viewports at or below this width use the mobile bottom-sheet inspector layout. */
export const MOBILE_VIEWPORT_MAX_PX = 768;
/** Viewports below this width cannot fit the docked inspector beside the centered time popover. */
export const TIME_POPOVER_INSPECTOR_MIN_PX = 1200;

const TRANSIENT_OVERLAYS: ReadonlySet<ActiveHudOverlay> = new Set<ActiveHudOverlay>([
  'views',
  'tools',
  'time',
]);

/** Transient popovers close on outside/canvas clicks; the drawer is a persistent panel. */
export function isTransientOverlay(overlay: ActiveHudOverlay): boolean {
  return TRANSIENT_OVERLAYS.has(overlay);
}

export function isNarrowViewport(viewportWidth: number): boolean {
  return viewportWidth <= NARROW_VIEWPORT_MAX_PX;
}

export function isMobileViewport(viewportWidth: number): boolean {
  return viewportWidth <= MOBILE_VIEWPORT_MAX_PX;
}

/**
 * Toggle a trigger: pressing the trigger of the open overlay closes it, any other
 * trigger replaces the current overlay (mutual exclusion — only one may be open).
 */
export function toggleOverlay(
  current: ActiveHudOverlay,
  target: Exclude<ActiveHudOverlay, 'none'>,
): ActiveHudOverlay {
  return current === target ? 'none' : target;
}

/**
 * Pointer-down somewhere in the document. `insideActiveRoot` is true when the
 * pointer landed inside the DOM subtree that owns the active overlay (its trigger
 * pill + popover). Transient popovers close on any other click, including the
 * WebGL canvas; the drawer stays open until explicitly closed.
 */
export function dismissOnOutsidePointer(
  current: ActiveHudOverlay,
  insideActiveRoot: boolean,
): ActiveHudOverlay {
  if (insideActiveRoot) return current;
  return isTransientOverlay(current) ? 'none' : current;
}

/**
 * Opening the search combobox dismisses transient popovers, and on narrow
 * viewports (≤1024px) also dismisses the drawer so the dropdown cannot overlap it.
 */
export function overlayAfterSearchOpened(
  current: ActiveHudOverlay,
  viewportWidth = 1440,
): ActiveHudOverlay {
  if (isNarrowViewport(viewportWidth)) return 'none';
  return isTransientOverlay(current) ? 'none' : current;
}

/**
 * A new selection (surface click, place, satellite, event, measurement) just
 * appeared. On narrow viewports the inspector wins over the drawer and the time
 * popover, because both would otherwise cover it. The time popover also yields
 * below 1200px, where `shouldShowInspector` hides the inspector behind it.
 */
export function overlayAfterSelection(
  current: ActiveHudOverlay,
  viewportWidth: number,
): ActiveHudOverlay {
  if (current === 'time' && viewportWidth < TIME_POPOVER_INSPECTOR_MIN_PX) return 'none';
  if (!isNarrowViewport(viewportWidth)) return current;
  if (current === 'layers' || current === 'time') return 'none';
  if (isMobileViewport(viewportWidth) && current !== 'none') return 'none';
  return current;
}

export interface InspectorVisibilityInput {
  overlay: ActiveHudOverlay;
  viewportWidth: number;
  searchOpen: boolean;
}

/**
 * Whether the docked inspector may render without overlapping other chrome.
 *  - The search dropdown drops into the inspector's docked slot, so it hides it.
 *  - ≤768px: the bottom sheet yields to any open overlay.
 *  - <1200px: the centered time popover overlaps the docked inspector, so hide it.
 *  - ≤1024px: the drawer shares its space → mutually exclusive.
 */
export function shouldShowInspector({
  overlay,
  viewportWidth,
  searchOpen,
}: InspectorVisibilityInput): boolean {
  if (searchOpen) return false;
  if (isMobileViewport(viewportWidth)) return overlay === 'none';
  if (overlay === 'time' && viewportWidth < TIME_POPOVER_INSPECTOR_MIN_PX) return false;
  if (isNarrowViewport(viewportWidth)) return overlay !== 'layers';
  return true;
}

export interface EscapeContext {
  zenMode: boolean;
  /** The photo lightbox closes before anything else inside the HUD. */
  lightboxOpen?: boolean;
  searchOpen: boolean;
  overlay: ActiveHudOverlay;
  hasMeasurement: boolean;
  hasSelection: boolean;
}

export type EscapeAction =
  | 'exit-zen'
  | 'close-lightbox'
  | 'close-search'
  | 'close-overlay'
  | 'cancel-measure'
  | 'clear-selection'
  | 'none';

/**
 * Deterministic Escape cascade — each press peels exactly one layer:
 * Lightbox → Zen → Search → Overlay → Measure → Selection.
 */
export function resolveEscapeAction(ctx: EscapeContext): EscapeAction {
  if (ctx.lightboxOpen) return 'close-lightbox';
  if (ctx.zenMode) return 'exit-zen';
  if (ctx.searchOpen) return 'close-search';
  if (ctx.overlay !== 'none') return 'close-overlay';
  if (ctx.hasMeasurement) return 'cancel-measure';
  if (ctx.hasSelection) return 'clear-selection';
  return 'none';
}

/** DOM id of the trigger that owns each overlay (focus is restored here on close). */
export const OVERLAY_TRIGGER_IDS: Record<Exclude<ActiveHudOverlay, 'none'>, string> = {
  views: 'views-menu-btn',
  layers: 'toggle-controls-btn',
  tools: 'tools-menu-btn',
  time: 'time-expand-btn',
};

/** `data-hud-overlay-root` value of the subtree that owns each overlay. */
export const OVERLAY_ROOTS: Record<Exclude<ActiveHudOverlay, 'none'>, string> = {
  views: 'actions',
  layers: 'actions',
  tools: 'actions',
  time: 'time',
};
