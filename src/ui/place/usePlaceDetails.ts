import { useEffect, useState } from 'react';
import {
  fetchPlaceDetails,
  placeDetailsRequestFor,
  type PlaceDetailsRequest,
} from '@/services/placeDetailsService';
import type { PlaceDetails, SurfaceInspection } from '@/types/terra';

export interface KeyedPlaceDetailsState {
  key: string | null;
  data: PlaceDetails | null;
  loading: boolean;
  error: string | null;
  partial: boolean;
}

const EMPTY_STATE: KeyedPlaceDetailsState = {
  key: null,
  data: null,
  loading: false,
  error: null,
  partial: false,
};

/**
 * Computes a stable, primitive cache/selection key for the active SurfaceInspection.
 * Stable across EarthEngine telemetry ticks so continuous solar/clock updates never re-trigger fetches.
 */
export function getPlaceSelectionKey(inspection: SurfaceInspection | null): string | null {
  if (!inspection) return null;
  const loc = inspection.matchedLocation;
  if (loc) {
    const titlePart = loc.wikiTitle ? `|${loc.wikiTitle}` : '';
    const qidPart = loc.wikidataId ? `|${loc.wikidataId}` : '';
    return `loc:${loc.id}${titlePart}${qidPart}@${loc.lat.toFixed(3)},${loc.lon.toFixed(3)}`;
  }
  const lat = Math.round(inspection.lat * 100) / 100 || 0;
  const lon = Math.round(inspection.lon * 100) / 100 || 0;
  return `geo:${lat.toFixed(2)},${lon.toFixed(2)}`;
}

/**
 * Builds the canonical PlaceDetailsRequest for a SurfaceInspection:
 *  - uses placeDetailsRequestFor(matchedLocation) when a curated/remote location is active
 *  - falls back to reverse-geo { lat, lon } for direct globe clicks.
 */
export function buildPlaceDetailsRequest(
  inspection: SurfaceInspection | null,
): PlaceDetailsRequest | null {
  if (!inspection) return null;
  if (inspection.matchedLocation) {
    return placeDetailsRequestFor(inspection.matchedLocation);
  }
  const lat = Math.round(inspection.lat * 100) / 100 || 0;
  const lon = Math.round(inspection.lon * 100) / 100 || 0;
  return { lat, lon };
}

/**
 * Keyed, AbortController-guarded hook for hydrating PlaceDetails for the active inspection.
 * Keying ensures switching places NEVER flashes stale hero images, summaries, or facts from the previous place.
 */
export function usePlaceDetails(inspection: SurfaceInspection | null): KeyedPlaceDetailsState {
  const [state, setState] = useState<KeyedPlaceDetailsState>(EMPTY_STATE);

  const selectionKey = getPlaceSelectionKey(inspection);
  const req = buildPlaceDetailsRequest(inspection);
  const reqTitle = req?.title;
  const reqLat = req?.lat;
  const reqLon = req?.lon;
  const reqQid = req?.qid;
  const reqCc = req?.cc;

  useEffect(() => {
    if (selectionKey === null) {
      setState(EMPTY_STATE);
      return;
    }

    const request: PlaceDetailsRequest = {};
    if (reqTitle !== undefined) request.title = reqTitle;
    if (reqLat !== undefined) request.lat = reqLat;
    if (reqLon !== undefined) request.lon = reqLon;
    if (reqQid !== undefined) request.qid = reqQid;
    if (reqCc !== undefined) request.cc = reqCc;

    const controller = new AbortController();
    setState({
      key: selectionKey,
      data: null,
      loading: true,
      error: null,
      partial: false,
    });

    void fetchPlaceDetails(request, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res === null) {
          setState({
            key: selectionKey,
            data: null,
            loading: false,
            error: 'Place details temporarily unavailable',
            partial: false,
          });
          return;
        }
        setState({
          key: selectionKey,
          data: res.details,
          loading: false,
          error: null,
          partial: Boolean(res.partial),
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState({
          key: selectionKey,
          data: null,
          loading: false,
          error: 'Place details temporarily unavailable',
          partial: false,
        });
      });

    return () => {
      controller.abort();
    };
  }, [selectionKey, reqTitle, reqLat, reqLon, reqQid, reqCc]);

  const matchesActive = selectionKey !== null && state.key === selectionKey;
  return {
    key: selectionKey,
    data: matchesActive ? state.data : null,
    loading: selectionKey !== null && (!matchesActive || state.loading),
    error: matchesActive ? state.error : null,
    partial: matchesActive ? state.partial : false,
  };
}
