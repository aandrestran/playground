import { useEffect, useRef, useState } from 'react';
import { getFlagEmoji, getFlagSvgUrl } from '@/data/countries';
import { sanitizeImageUrl } from '@/services/placeDetailsService';
import type { GeoLocation, LocationCategory, SatelliteDefinition } from '@/types/terra';
import {
  formatPlaceBadge,
  formatPlaceSubtitle,
  resolveLocationCountryCode,
  type SearchGroup,
  type SearchResult,
} from '@/ui/search/searchModel';

export interface RichSearchResultsProps {
  query: string;
  groups: SearchGroup[];
  flatResults: SearchResult[];
  highlightIdx: number;
  scrollTick: number;
  isSearchingRemote: boolean;
  remoteFailed: boolean;
  onHighlight: (idx: number) => void;
  onCommit: (res: SearchResult) => void;
  onClearRecents?: () => void;
}

function CategoryFallbackIcon({ kind }: { kind: LocationCategory | 'coordinates' | 'satellite' }) {
  switch (kind) {
    case 'coordinates':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="7" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'city':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M4 20V9l5-3v14M9 20V5l6-2v17M15 20v-9l5 2v7M2 20h20" />
          <path d="M11.5 8h1M11.5 11.5h1M11.5 15h1" strokeLinecap="round" />
        </svg>
      );
    case 'natural':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M3 19 9.5 7l4.5 7 2.5-3.5L21 19H3z" strokeLinejoin="round" />
        </svg>
      );
    case 'spaceport':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M12 3c3 2.5 4.5 6 4.5 10.5L12 17l-4.5-3.5C7.5 9 9 5.5 12 3z" strokeLinejoin="round" />
          <path d="M9.5 15.5 7 19m7.5-3.5L17 19M12 17v4" strokeLinecap="round" />
          <circle cx="12" cy="9.5" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'landmark':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M12 3 4 7.5h16L12 3zM5.5 10.5v7M9.8 10.5v7M14.2 10.5v7M18.5 10.5v7M3.5 19.5h17" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'satellite':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <rect x="9.5" y="9.5" width="5" height="5" rx="1" transform="rotate(-45 12 12)" />
          <path d="M3.5 7.5 7 4l3.5 3.5-3.5 3.5-3.5-3.5zM13.5 17.5 17 14l3.5 3.5-3.5 3.5-3.5-3.5z" strokeLinejoin="round" />
          <path d="m14.5 9.5 2-2M7.5 16.5l2-2" strokeLinecap="round" />
        </svg>
      );
    case 'country':
    case 'region':
    default:
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.8 12h16.4M12 3.5a12.5 12.5 0 0 1 0 17M12 3.5a12.5 12.5 0 0 0 0 17" />
        </svg>
      );
  }
}

function PlaceThumbnail({ loc }: { loc: GeoLocation }) {
  const safeThumb = sanitizeImageUrl(loc.thumbnailUrl, 330);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const fallbackKind = loc.source === 'coordinates' ? 'coordinates' : loc.category;
  const showImage = Boolean(safeThumb && failedUrl !== safeThumb);

  return (
    <span className={`search-thumb is-${fallbackKind}`} aria-hidden="true">
      {showImage ? (
        <img
          className="search-thumb-img"
          src={safeThumb}
          referrerPolicy="no-referrer"
          loading="lazy"
          alt=""
          width={40}
          height={40}
          onError={() => setFailedUrl(safeThumb ?? null)}
        />
      ) : (
        <span className="search-thumb-icon">
          <CategoryFallbackIcon kind={fallbackKind} />
        </span>
      )}
    </span>
  );
}

function SatelliteThumbnail({ sat }: { sat: SatelliteDefinition }) {
  return (
    <span
      className="search-thumb is-satellite"
      style={{ color: sat.color }}
      aria-hidden="true"
    >
      <span className="search-thumb-icon">
        <CategoryFallbackIcon kind="satellite" />
      </span>
    </span>
  );
}

function FlagBadge({ code }: { code: string | null }) {
  const [failedCode, setFailedCode] = useState<string | null>(null);
  if (!code) return null;

  const svgUrl = getFlagSvgUrl(code);
  const emoji = getFlagEmoji(code);
  if (svgUrl && failedCode !== code) {
    return (
      <img
        className="search-flag-img"
        src={svgUrl}
        referrerPolicy="no-referrer"
        loading="lazy"
        alt=""
        width={16}
        height={12}
        onError={() => setFailedCode(code)}
      />
    );
  }
  if (!emoji) return null;
  return (
    <span className="search-flag-emoji" aria-hidden="true">
      {emoji}
    </span>
  );
}

function PlaceRowContent({ loc }: { loc: GeoLocation }) {
  const cc = resolveLocationCountryCode(loc);
  const subtitle = formatPlaceSubtitle(loc);
  const badge = formatPlaceBadge(loc);
  const summary =
    loc.source === 'coordinates'
      ? ''
      : loc.summary.trim() && loc.summary.trim().toLowerCase() !== subtitle.toLowerCase()
        ? loc.summary.trim()
        : '';
  const badgeModifier =
    loc.source === 'coordinates'
      ? ' is-coord'
      : loc.category === 'spaceport'
        ? ' is-spaceport'
        : loc.category === 'natural'
          ? ' is-natural'
          : '';

  return (
    <>
      <PlaceThumbnail loc={loc} />
      <span className="search-row-body">
        <span className="search-row-top">
          <span className="search-row-title">{loc.name}</span>
          <span className={`search-row-badge mono${badgeModifier}`}>{badge}</span>
        </span>
        <span className="search-row-meta">
          <FlagBadge code={cc} />
          <span className="search-row-subtitle">{subtitle}</span>
        </span>
        {summary && <span className="search-row-desc">{summary}</span>}
      </span>
    </>
  );
}

function SatelliteRowContent({ sat }: { sat: SatelliteDefinition }) {
  return (
    <>
      <SatelliteThumbnail sat={sat} />
      <span className="search-row-body">
        <span className="search-row-top">
          <span className="search-row-title">{sat.name}</span>
          <span className="search-row-badge mono is-sat">{sat.regime}</span>
        </span>
        <span className="search-row-meta">
          <span className="search-sat-dot" style={{ backgroundColor: sat.color }} aria-hidden="true" />
          <span className="search-row-subtitle mono">
            NORAD {sat.noradId} · {sat.agency}
          </span>
        </span>
        {sat.description && <span className="search-row-desc">{sat.description}</span>}
      </span>
    </>
  );
}

function LoadingSkeleton() {
  return (
    <div className="search-skeleton-wrap" role="status" aria-live="polite" aria-busy="true">
      <div className="search-loading-bar">
        <span className="search-spinner" aria-hidden="true" />
        <span>Searching global places…</span>
      </div>
      <div className="search-skeleton-row" aria-hidden="true">
        <span className="search-skeleton-thumb" />
        <span className="search-skeleton-lines">
          <span className="search-skeleton-line is-title" />
          <span className="search-skeleton-line is-sub" />
        </span>
      </div>
      <div className="search-skeleton-row" aria-hidden="true">
        <span className="search-skeleton-thumb" />
        <span className="search-skeleton-lines">
          <span className="search-skeleton-line is-title is-short" />
          <span className="search-skeleton-line is-sub" />
        </span>
      </div>
    </div>
  );
}

export function SearchResults({
  query,
  groups,
  flatResults,
  highlightIdx,
  scrollTick,
  isSearchingRemote,
  remoteFailed,
  onHighlight,
  onCommit,
  onClearRecents,
}: RichSearchResultsProps) {
  const optionRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const trimmedQuery = query.trim();

  useEffect(() => {
    if (scrollTick === 0 || highlightIdx < 0) return;
    const el = optionRefs.current.get(highlightIdx);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIdx, scrollTick]);

  // Zero-results empty state (never silently collapse dropdown)
  if (trimmedQuery.length > 0 && flatResults.length === 0 && !isSearchingRemote) {
    return (
      <div className="search-empty-panel" data-testid="search-empty-state" role="status" aria-live="polite">
        <div className="search-empty-title">No places found for “{trimmedQuery}”</div>
        <div className="search-empty-hint">
          Try a city, landmark, satellite, or coordinates like <span className="mono">35.68, 139.65</span>
        </div>
        {remoteFailed && (
          <div className="search-empty-offline mono">
            Global search is offline — local catalog &amp; coordinates remain available.
          </div>
        )}
      </div>
    );
  }

  let runningIdx = 0;
  const hasRecentsGroup = groups.some((g) => g.id === 'recent');

  return (
    <div className="search-results-inner">
      {flatResults.length > 0 && (
        <div
          id="search-results-listbox"
          className="search-listbox"
          role="listbox"
          aria-label="Search suggestions"
        >
          {groups.map((group) => {
            const headerId = `search-group-label-${group.id}`;
            return (
              <div key={group.id} className="search-group" role="group" aria-labelledby={headerId}>
                <div className="search-group-header" role="presentation">
                  <span id={headerId} className="search-group-label mono">
                    {group.label}
                  </span>
                </div>
                {group.items.map((res) => {
                  const optionIdx = runningIdx;
                  runningIdx += 1;
                  const isHighlighted = optionIdx === highlightIdx;
                  const rowKey =
                    res.kind === 'location'
                      ? `${group.id}-loc-${res.item.id}-${optionIdx}`
                      : `${group.id}-sat-${res.item.noradId}-${optionIdx}`;

                  return (
                    <button
                      key={rowKey}
                      ref={(node) => {
                        if (node) optionRefs.current.set(optionIdx, node);
                        else optionRefs.current.delete(optionIdx);
                      }}
                      id={`search-option-${optionIdx}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      data-testid="search-result-item"
                      aria-selected={isHighlighted}
                      className={`search-rich-item${isHighlighted ? ' is-highlighted' : ''}`}
                      onMouseEnter={() => onHighlight(optionIdx)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onCommit(res)}
                    >
                      {res.kind === 'location' ? (
                        <PlaceRowContent loc={res.item} />
                      ) : (
                        <SatelliteRowContent sat={res.item} />
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {hasRecentsGroup && onClearRecents && (
        <div className="search-recents-footer">
          <button
            type="button"
            tabIndex={-1}
            className="search-recents-clear"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onClearRecents}
          >
            Clear recent searches
          </button>
        </div>
      )}

      {isSearchingRemote && flatResults.length === 0 && <LoadingSkeleton />}

      {isSearchingRemote && flatResults.length > 0 && (
        <div className="search-loading-bar is-inline" role="status" aria-live="polite">
          <span className="search-spinner" aria-hidden="true" />
          <span>Searching global places…</span>
        </div>
      )}

      {!isSearchingRemote && remoteFailed && flatResults.length > 0 && (
        <div className="search-offline-note mono" role="status">
          Global search offline · showing local catalog
        </div>
      )}
    </div>
  );
}
