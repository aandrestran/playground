import { useEffect, useMemo, useRef, useState } from 'react';
import { searchLocations } from '@/data/locations';
import { TRACKED_SATELLITES } from '@/data/satellites';
import { formatCoordDD } from '@/engine/math/geo';
import type { CameraPresetId, GeoLocation, SatelliteDefinition } from '@/types/terra';

interface TopBarProps {
  simulationDateMs: number;
  subsolarLat: number;
  subsolarLon: number;
  activePreset: CameraPresetId | null;
  drawerOpen: boolean;
  onSelectPreset: (preset: CameraPresetId) => void;
  onSelectLocation: (loc: GeoLocation) => void;
  onSelectSatellite: (noradId: number) => void;
  onToggleDrawer: () => void;
  onEnterZenMode: () => void;
}

type SearchResult =
  | { kind: 'location'; item: GeoLocation }
  | { kind: 'satellite'; item: SatelliteDefinition };

const PRESETS: { id: CameraPresetId; label: string }[] = [
  { id: 'orbital', label: 'Orbital' },
  { id: 'terminator', label: 'Terminator' },
  { id: 'iss', label: 'ISS Chase' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'himalayas', label: 'Himalayas 3D' },
  { id: 'earth-moon', label: 'Earth–Moon' },
];

export function TopBar({
  simulationDateMs,
  subsolarLat,
  subsolarLon,
  activePreset,
  drawerOpen,
  onSelectPreset,
  onSelectLocation,
  onSelectSatellite,
  onToggleDrawer,
  onEnterZenMode,
}: TopBarProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const utcStr = useMemo(() => {
    const d = new Date(simulationDateMs);
    return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  }, [simulationDateMs]);

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim().toLowerCase();
    const matchedSats: SearchResult[] = TRACKED_SATELLITES.filter((s) => {
      if (!q) return s.noradId === 25544 || s.noradId === 20580;
      return (
        s.name.toLowerCase().includes(q) ||
        s.shortName.toLowerCase().includes(q) ||
        String(s.noradId).includes(q) ||
        s.agency.toLowerCase().includes(q)
      );
    }).map((item) => ({ kind: 'satellite', item }));

    const matchedLocs: SearchResult[] = searchLocations(q, q ? 8 : 6).map((item) => ({
      kind: 'location',
      item,
    }));

    return [...matchedSats, ...matchedLocs].slice(0, 10);
  }, [query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if ((e.key === '/' && !inInput) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  const commitResult = (res: SearchResult) => {
    if (res.kind === 'location') {
      onSelectLocation(res.item);
    } else {
      onSelectSatellite(res.item.noradId);
    }
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <header className="top-bar">
      <div className="top-left-cluster">
        <div className="brand-pill glass-panel hud-interactive">
          <h1 className="brand-heading">TERRA</h1>
          <span className="brand-divider" aria-hidden="true" />
          <div className="brand-telemetry">
            <span id="utc-clock" className="brand-utc mono">
              {utcStr}
            </span>
            <span className="brand-subsolar mono">
              Sun {formatCoordDD(subsolarLat, 'N', 'S', 1)}, {formatCoordDD(subsolarLon, 'E', 'W', 1)}
            </span>
          </div>
        </div>

        <div className="search-wrap hud-interactive" ref={wrapRef}>
          <div className="search-box glass-panel">
            <svg className="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              id="global-search-input"
              ref={inputRef}
              className="search-input"
              type="text"
              value={query}
              placeholder="Search cities, peaks, ISS…"
              aria-label="Search global cities, landmarks, or satellites"
              aria-expanded={open}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHighlightIdx((i) => Math.min(results.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHighlightIdx((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter' && results[highlightIdx]) {
                  e.preventDefault();
                  commitResult(results[highlightIdx]);
                } else if (e.key === 'Escape') {
                  setOpen(false);
                  inputRef.current?.blur();
                }
              }}
            />
            <span className="search-kbd mono">/</span>
          </div>

          {open && results.length > 0 && (
            <div id="search-results-list" className="search-dropdown glass-panel" role="listbox">
              {results.map((res, idx) => {
                const key = res.kind === 'location' ? `loc-${res.item.id}` : `sat-${res.item.noradId}`;
                const title = res.item.name;
                const sub =
                  res.kind === 'location'
                    ? `${res.item.country} · ${formatCoordDD(res.item.lat, 'N', 'S', 1)}, ${formatCoordDD(res.item.lon, 'E', 'W', 1)}`
                    : `NORAD ${res.item.noradId} · ${res.item.agency}`;
                const tag = res.kind === 'satellite' ? res.item.regime : res.item.category;
                const tagClass =
                  res.kind === 'satellite'
                    ? ' is-sat'
                    : res.item.category === 'spaceport'
                      ? ' is-spaceport'
                      : '';
                return (
                  <button
                    key={key}
                    type="button"
                    role="option"
                    aria-selected={idx === highlightIdx}
                    className={`search-item${idx === highlightIdx ? ' is-highlighted' : ''}`}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => commitResult(res)}
                  >
                    <span className="search-item-main">
                      <span className="search-item-name">{title}</span>
                      <span className="search-item-sub mono">{sub}</span>
                    </span>
                    <span className={`search-item-tag mono${tagClass}`}>{tag}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="top-right-cluster hud-interactive">
        <nav className="preset-strip glass-panel" aria-label="Camera viewpoints">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              id={`preset-${p.id}`}
              type="button"
              className={`preset-btn${activePreset === p.id ? ' is-active' : ''}`}
              onClick={() => onSelectPreset(p.id)}
            >
              {p.label}
            </button>
          ))}
        </nav>

        <button
          id="toggle-controls-btn"
          type="button"
          className={`icon-btn glass-panel${drawerOpen ? ' is-active' : ''}`}
          onClick={onToggleDrawer}
          aria-expanded={drawerOpen}
          title="Layers, satellites & telemetry"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" />
            <circle cx="9" cy="7" r="2" fill="currentColor" />
            <circle cx="15" cy="12" r="2" fill="currentColor" />
            <circle cx="11" cy="17" r="2" fill="currentColor" />
          </svg>
          <span>Controls</span>
        </button>

        <button
          id="zen-mode-btn"
          type="button"
          className="icon-btn glass-panel"
          onClick={onEnterZenMode}
          title="Hide HUD (H)"
          aria-label="Hide HUD"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
            <path d="M3 3l18 18" />
            <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
            <path d="M9.9 4.2A10.4 10.4 0 0 1 12 4c5.5 0 9.6 4.2 10.5 8-.4 1.6-1.4 3.4-3 4.8" />
            <path d="M6.3 6.3C4.1 7.8 2.6 9.9 1.5 12c.9 3.8 5 8 10.5 8 1.5 0 2.9-.3 4.2-.8" />
          </svg>
        </button>
      </div>
    </header>
  );
}
