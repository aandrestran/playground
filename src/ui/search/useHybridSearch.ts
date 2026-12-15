import { useCallback, useEffect, useMemo, useState } from 'react';
import { parseCoordinateQuery } from '@/data/locations';
import { normalizeSearchQuery, searchPlaces } from '@/services/placeSearchService';
import type { GeoLocation, PlaceSearchResponse } from '@/types/terra';
import { addRecentSearch, clearRecentSearches, loadRecentSearches } from '@/ui/search/recents';
import {
  buildHybridSearchResults,
  type SearchGroup,
  type SearchResult,
} from '@/ui/search/searchModel';

export const REMOTE_SEARCH_DEBOUNCE_MS = 300;

interface RemoteSearchState {
  queryKey: string;
  results: GeoLocation[];
  loading: boolean;
  failed: boolean;
}

const INITIAL_REMOTE_STATE: RemoteSearchState = {
  queryKey: '',
  results: [],
  loading: false,
  failed: false,
};

export interface UseHybridSearchOptions {
  debounceMs?: number;
  searchRemote?: (query: string, signal?: AbortSignal) => Promise<PlaceSearchResponse | null>;
}

export interface HybridSearchHookResult {
  query: string;
  groups: SearchGroup[];
  flatResults: SearchResult[];
  isSearchingRemote: boolean;
  remoteFailed: boolean;
  hasCoordinateMatch: boolean;
  isEmptyQuery: boolean;
  recents: GeoLocation[];
  recordRecent: (loc: GeoLocation) => void;
  clearRecents: () => void;
}

/**
 * Two-tier hybrid place search hook:
 * - 0 ms local tier: coordinate parser, curated catalog (NFD diacritic + alias search), tracked satellites, recents.
 * - 300 ms debounced remote tier: `/api/place-search` (with direct CORS fallback) cancelled via AbortController.
 */
export function useHybridSearch(
  query: string,
  enabled: boolean,
  options: UseHybridSearchOptions = {},
): HybridSearchHookResult {
  const { debounceMs = REMOTE_SEARCH_DEBOUNCE_MS, searchRemote = searchPlaces } = options;

  const [recents, setRecents] = useState<GeoLocation[]>(() => loadRecentSearches());
  const [remoteState, setRemoteState] = useState<RemoteSearchState>(INITIAL_REMOTE_STATE);

  const trimmed = query.trim();
  const parsedCoord = useMemo(() => (trimmed ? parseCoordinateQuery(trimmed) : null), [trimmed]);
  const normalizedKey = useMemo(() => normalizeSearchQuery(trimmed), [trimmed]);
  const shouldSearchRemote = enabled && normalizedKey !== null && parsedCoord === null;

  useEffect(() => {
    if (!shouldSearchRemote || !normalizedKey) {
      setRemoteState((prev) => (prev.queryKey === '' ? prev : INITIAL_REMOTE_STATE));
      return;
    }

    const controller = new AbortController();
    let active = true;

    const timer = window.setTimeout(() => {
      setRemoteState((prev) =>
        prev.queryKey === normalizedKey
          ? { ...prev, loading: true, failed: false }
          : { queryKey: normalizedKey, results: [], loading: true, failed: false },
      );

      searchRemote(normalizedKey, controller.signal)
        .then((res) => {
          if (!active || controller.signal.aborted) return;
          if (res === null) {
            setRemoteState({ queryKey: normalizedKey, results: [], loading: false, failed: true });
          } else {
            setRemoteState({
              queryKey: normalizedKey,
              results: res.results,
              loading: false,
              failed: false,
            });
          }
        })
        .catch(() => {
          if (!active || controller.signal.aborted) return;
          setRemoteState({ queryKey: normalizedKey, results: [], loading: false, failed: true });
        });
    }, debounceMs);

    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [debounceMs, normalizedKey, searchRemote, shouldSearchRemote]);

  const isSettledForCurrent =
    shouldSearchRemote && remoteState.queryKey === normalizedKey && !remoteState.loading;
  const isSearchingRemote = shouldSearchRemote && !isSettledForCurrent;
  const activeRemoteResults = isSettledForCurrent ? remoteState.results : [];
  const remoteFailed = isSettledForCurrent ? remoteState.failed : false;

  const built = useMemo(
    () =>
      buildHybridSearchResults({
        query,
        remoteResults: activeRemoteResults,
        recents,
      }),
    [activeRemoteResults, query, recents],
  );

  const recordRecent = useCallback((loc: GeoLocation) => {
    setRecents((prev) => addRecentSearch(loc, prev));
  }, []);

  const clearRecents = useCallback(() => {
    clearRecentSearches();
    setRecents([]);
  }, []);

  return {
    query,
    groups: built.groups,
    flatResults: built.flatResults,
    isSearchingRemote,
    remoteFailed,
    hasCoordinateMatch: built.coordinateMatch !== null,
    isEmptyQuery: built.isEmptyQuery,
    recents,
    recordRecent,
    clearRecents,
  };
}
