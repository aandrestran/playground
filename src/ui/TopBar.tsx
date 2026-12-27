import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import '@/styles/search.css';
import type { CameraPresetId, GeoLocation } from '@/types/terra';
import type { ActiveHudOverlay } from '@/ui/hudState';
import { SearchResults } from '@/ui/search/SearchResults';
import { searchResultKey, type SearchResult } from '@/ui/search/searchModel';
import { useHybridSearch } from '@/ui/search/useHybridSearch';

export type { SearchResult };

/** Props handed to a search results renderer (optional override hook). */
export interface SearchResultsRenderProps {
  query: string;
  results: SearchResult[];
  highlightIdx: number;
  onHighlight: (idx: number) => void;
  onCommit: (res: SearchResult) => void;
}

interface TopBarProps {
  activePreset: CameraPresetId | null;
  overlay: ActiveHudOverlay;
  hasMeasurement: boolean;
  searchOpen: boolean;
  disabled?: boolean;
  onSearchOpenChange: (open: boolean) => void;
  onToggleOverlay: (overlay: 'views' | 'layers' | 'tools') => void;
  onCloseOverlay: () => void;
  onHome: () => void;
  onSelectPreset: (preset: CameraPresetId) => void;
  onSelectLocation: (loc: GeoLocation) => void;
  onSelectSatellite: (noradId: number) => void;
  onToggleMeasure: () => void;
  onShareView: () => void;
  onCaptureSnapshot: () => void;
  onEnterZenMode: () => void;
  /** Optional override for the dropdown body. */
  renderSearchResults?: (props: SearchResultsRenderProps) => ReactNode;
  /** Optional override for result computation. */
  useResults?: (query: string) => SearchResult[];
}

const PRESETS: { id: CameraPresetId; label: string; hint: string }[] = [
  { id: 'orbital', label: 'Orbital', hint: 'Full-disk overview' },
  { id: 'terminator', label: 'Terminator', hint: 'Day / night line' },
  { id: 'iss', label: 'ISS Chase', hint: 'Follow the station' },
  { id: 'aurora', label: 'Aurora', hint: 'Polar oval' },
  { id: 'himalayas', label: 'Himalayas 3D', hint: 'Terrain relief' },
  { id: 'earth-moon', label: 'Earth–Moon', hint: 'Lunar system' },
];

const Icon = {
  search: (
    <svg className="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  ),
  views: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
  ),
  layers: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="m12 3 9 5-9 5-9-5 9-5z" />
      <path d="m3 13 9 5 9-5" />
    </svg>
  ),
  tools: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.9" />
      <circle cx="12" cy="12" r="1.9" />
      <circle cx="19" cy="12" r="1.9" />
    </svg>
  ),
  measure: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="M4 18c4-9 12-9 16 0" />
      <circle cx="4" cy="18" r="2" fill="currentColor" />
      <circle cx="20" cy="18" r="2" fill="currentColor" />
    </svg>
  ),
  share: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  ),
  snapshot: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  ),
  zen: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
      <path d="M9.9 4.2A10.4 10.4 0 0 1 12 4c5.5 0 9.6 4.2 10.5 8-.4 1.6-1.4 3.4-3 4.8" />
      <path d="M6.3 6.3C4.1 7.8 2.6 9.9 1.5 12c.9 3.8 5 8 10.5 8 1.5 0 2.9-.3 4.2-.8" />
    </svg>
  ),
};

/** Roving arrow-key focus inside a popover menu (Up/Down/Left/Right/Home/End). */
function handleMenuKeyDown(e: React.KeyboardEvent<HTMLElement>) {
  const keys = ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
  if (items.length === 0) return;
  e.preventDefault();
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  let next = current;
  if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (current + 1 + items.length) % items.length;
  else next = (current - 1 + items.length) % items.length;
  items[next]?.focus();
}

function useNoopResults(_query: string): SearchResult[] | null {
  return null;
}

function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 768px)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setCompact(e.matches);
    setCompact(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return compact;
}

export const TopBar = memo(function TopBar({
  activePreset,
  overlay,
  hasMeasurement,
  searchOpen,
  disabled = false,
  onSearchOpenChange,
  onToggleOverlay,
  onCloseOverlay,
  onHome,
  onSelectPreset,
  onSelectLocation,
  onSelectSatellite,
  onToggleMeasure,
  onShareView,
  onCaptureSnapshot,
  onEnterZenMode,
  renderSearchResults,
  useResults,
}: TopBarProps) {
  const [query, setQuery] = useState('');
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const [scrollTick, setScrollTick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewsRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const isCompactViewport = useIsCompactViewport();

  const hybrid = useHybridSearch(query, searchOpen && !useResults);
  const useOverrideResults = useResults ?? useNoopResults;
  const overrideResults = useOverrideResults(query);
  const results = overrideResults ?? hybrid.flatResults;

  const displayGroups = useMemo(() => {
    if (overrideResults === null) return hybrid.groups;
    if (overrideResults.length === 0) return [];
    return [{ id: 'featured' as const, label: 'Results', items: overrideResults }];
  }, [hybrid.groups, overrideResults]);

  const isSearchingRemote = overrideResults === null ? hybrid.isSearchingRemote : false;
  const remoteFailed = overrideResults === null ? hybrid.remoteFailed : false;

  // The default follows the highest-ranked hit. An explicit choice follows its
  // identity when debounced global results insert rows ahead of it.
  const chosenIdx = highlightKey === null ? 0 : results.findIndex((r) => searchResultKey(r) === highlightKey);
  const highlightIdx = results.length ? Math.max(0, chosenIdx) : -1;
  const highlight = (idx: number, keyboard = false) => {
    const hit = results[idx];
    setHighlightKey(hit ? searchResultKey(hit) : null);
    setScrollTick((tick) => keyboard ? tick + 1 : 0);
  };

  const updateQuery = (value: string) => {
    setQuery(value);
    setHighlightKey(null);
    setScrollTick(0);
    if (dropdownRef.current) dropdownRef.current.scrollTop = 0;
  };

  const clearRecents = () => {
    hybrid.clearRecents();
    updateQuery('');
    inputRef.current?.focus();
  };

  useEffect(() => {
    if (disabled && searchOpen) onSearchOpenChange(false);
  }, [disabled, searchOpen, onSearchOpenChange]);

  // When the search is closed externally (Escape cascade, overlay opened) drop focus too.
  useEffect(() => {
    if (searchOpen) return;
    setHighlightKey(null);
    setScrollTick(0);
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
  }, [searchOpen]);

  // Move focus into a popover when it opens so keyboard users land on the first item.
  useEffect(() => {
    const root = overlay === 'views' ? viewsRef.current : overlay === 'tools' ? toolsRef.current : null;
    if (!root) return;
    const preferred =
      root.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
      root.querySelector<HTMLButtonElement>('button');
    preferred?.focus({ preventScroll: true });
  }, [overlay]);

  useEffect(() => {
    if (disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inTextInput =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === 'TEXTAREA' ||
          (target.tagName === 'INPUT' &&
            !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(
              (target as HTMLInputElement).type.toLowerCase(),
            )));
      const isSlash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !inTextInput;
      const isCmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
      if (isSlash || isCmdK) {
        e.preventDefault();
        inputRef.current?.focus();
        onSearchOpenChange(true);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onSearchOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [disabled, onSearchOpenChange]);

  const commitResult = (res: SearchResult) => {
    if (res.kind === 'location') {
      hybrid.recordRecent(res.item);
      onSelectLocation(res.item);
    } else {
      onSelectSatellite(res.item.noradId);
    }
    updateQuery('');
    onSearchOpenChange(false);
    inputRef.current?.blur();
  };

  const hasRawQuery = query.length > 0;
  const hasQuery = query.trim().length > 0;
  const showCustomEmpty = Boolean(renderSearchResults) && searchOpen && hasQuery && results.length === 0 && !isSearchingRemote;
  const dropdownOpen = searchOpen && (results.length > 0 || isSearchingRemote || hasQuery);
  const activeOptionId =
    dropdownOpen && highlightIdx >= 0
      ? `search-option-${highlightIdx}`
      : undefined;

  const runTool = (fn: () => void) => {
    onCloseOverlay();
    fn();
  };

  return (
    <header className="top-bar">
      {/* 1. Top-left unified brand + search capsule */}
      <div
        className="search-anchor hud-interactive"
        ref={wrapRef}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && searchOpen) {
            e.stopPropagation();
            onSearchOpenChange(false);
            if (document.activeElement instanceof HTMLElement && wrapRef.current?.contains(document.activeElement)) {
              document.activeElement.blur();
            }
          }
        }}
        onBlur={(e) => {
          if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) {
            onSearchOpenChange(false);
          }
        }}
      >
        <div className="search-capsule glass-panel">
          <button
            id="brand-home-btn"
            type="button"
            className="brand-home-btn"
            onClick={onHome}
            title="Reset to orbital home view"
            aria-label="TERRA — reset to home view"
          >
            <span className="brand-heading" aria-hidden="true">
              TERRA
            </span>
          </button>
          <span className="brand-divider" aria-hidden="true" />
          {Icon.search}
          <input
            id="global-search-input"
            ref={inputRef}
            className="search-input"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-controls={dropdownOpen && results.length > 0 ? 'search-results-listbox' : 'search-results-list'}
            aria-expanded={dropdownOpen}
            aria-activedescendant={activeOptionId}
            value={query}
            placeholder={isCompactViewport ? 'Search places…' : 'Search places, satellites…'}
            aria-label="Search global cities, landmarks, coordinates, or satellites"
            autoComplete="off"
            spellCheck={false}
            onFocus={() => onSearchOpenChange(true)}
            onChange={(e) => {
              updateQuery(e.target.value);
              onSearchOpenChange(true);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!searchOpen) onSearchOpenChange(true);
                const next = searchOpen ? highlightIdx + (e.key === 'ArrowDown' ? 1 : -1) : 0;
                highlight(Math.max(0, Math.min(next, results.length - 1)), true);
              } else if (e.key === 'Enter' && dropdownOpen && highlightIdx >= 0) {
                e.preventDefault();
                commitResult(results[highlightIdx]);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                onSearchOpenChange(false);
                inputRef.current?.blur();
              }
            }}
          />
          {hasRawQuery ? (
            <button
              id="search-clear-btn"
              type="button"
              className="search-clear-btn"
              aria-label="Clear search"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                updateQuery('');
                inputRef.current?.focus();
                onSearchOpenChange(true);
              }}
            >
              ✕
            </button>
          ) : (
            <span className="search-kbd mono" aria-hidden="true">
              /
            </span>
          )}
        </div>

        {dropdownOpen && (
          <div
            ref={dropdownRef}
            id="search-results-list"
            className={`search-dropdown glass-panel${renderSearchResults ? '' : ' search-dropdown--rich'}`}
            tabIndex={-1}
          >
            {renderSearchResults ? (
              showCustomEmpty ? (
                <div className="search-empty mono" data-testid="search-empty-state" role="status">
                  No matches for “{query.trim()}”
                </div>
              ) : results.length > 0 ? (
                <div id="search-results-listbox" role="listbox" aria-label="Search suggestions">
                  {renderSearchResults({
                    query,
                    results,
                    highlightIdx: Math.max(0, highlightIdx),
                    onHighlight: highlight,
                    onCommit: commitResult,
                  })}
                </div>
              ) : null
            ) : (
              <SearchResults
                query={query}
                groups={displayGroups}
                flatResults={results}
                highlightIdx={highlightIdx}
                scrollTick={scrollTick}
                isSearchingRemote={isSearchingRemote}
                remoteFailed={remoteFailed}
                onHighlight={highlight}
                onCommit={commitResult}
                onClearRecents={overrideResults === null ? clearRecents : undefined}
              />
            )}
          </div>
        )}
      </div>

      {/* 2. Top-right unified 3-trigger action pill */}
      <div className="action-anchor hud-interactive" data-hud-overlay-root="actions">
        <nav className="hud-action-pill glass-panel" aria-label="Views, layers and tools">
          <button
            id="views-menu-btn"
            type="button"
            className={`action-pill-btn${overlay === 'views' ? ' is-active' : ''}`}
            aria-haspopup="true"
            aria-expanded={overlay === 'views'}
            aria-controls="views-popover"
            title="Camera views"
            onClick={() => onToggleOverlay('views')}
          >
            {Icon.views}
            <span className="action-pill-label">Views</span>
          </button>
          <button
            id="toggle-controls-btn"
            type="button"
            className={`action-pill-btn${overlay === 'layers' ? ' is-active' : ''}`}
            aria-expanded={overlay === 'layers'}
            aria-controls="control-drawer"
            title="Layers, saved places, journeys, events & satellites"
            onClick={() => onToggleOverlay('layers')}
          >
            {Icon.layers}
            <span className="action-pill-label">Layers</span>
          </button>
          <button
            id="tools-menu-btn"
            type="button"
            className={`action-pill-btn${overlay === 'tools' || hasMeasurement ? ' is-active' : ''}`}
            aria-haspopup="true"
            aria-expanded={overlay === 'tools'}
            aria-controls="tools-popover"
            aria-label="Tools"
            title="Measure, share, snapshot & hide HUD"
            onClick={() => onToggleOverlay('tools')}
          >
            {Icon.tools}
            <span className="action-pill-label">Tools</span>
          </button>
        </nav>

        {overlay === 'views' && (
          <div
            id="views-popover"
            ref={viewsRef}
            className="hud-popover views-popover glass-panel"
            role="group"
            aria-label="Camera viewpoints"
            onKeyDown={handleMenuKeyDown}
          >
            {PRESETS.map((p) => (
              <button
                key={p.id}
                id={`preset-${p.id}`}
                type="button"
                aria-pressed={activePreset === p.id}
                className={`preset-btn${activePreset === p.id ? ' is-active' : ''}`}
                onClick={() => {
                  onSelectPreset(p.id);
                  onCloseOverlay();
                }}
              >
                <span className="preset-label">{p.label}</span>
                <span className="preset-hint">{p.hint}</span>
              </button>
            ))}
          </div>
        )}

        {overlay === 'tools' && (
          <div
            id="tools-popover"
            ref={toolsRef}
            className="hud-popover tools-popover glass-panel"
            role="group"
            aria-label="Tools"
            onKeyDown={handleMenuKeyDown}
          >
            <button
              id="measure-tool-btn"
              type="button"
              className={`tool-btn${hasMeasurement ? ' is-active' : ''}`}
              aria-pressed={hasMeasurement}
              title="Measure 3D distance (Shift+Click)"
              onClick={() => runTool(onToggleMeasure)}
            >
              {Icon.measure}
              <span>{hasMeasurement ? 'Stop measuring' : 'Measure distance'}</span>
            </button>
            <button id="share-view-btn" type="button" className="tool-btn" onClick={() => runTool(onShareView)}>
              {Icon.share}
              <span>Copy view link</span>
            </button>
            <button id="snapshot-btn" type="button" className="tool-btn" onClick={() => runTool(onCaptureSnapshot)}>
              {Icon.snapshot}
              <span>PNG snapshot</span>
            </button>
            <button id="zen-mode-btn" type="button" className="tool-btn" onClick={() => runTool(onEnterZenMode)}>
              {Icon.zen}
              <span>
                Hide HUD <kbd className="mono">H</kbd>
              </span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
});
