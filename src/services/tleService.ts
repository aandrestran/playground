export interface TleRecord {
  noradId: number;
  line1: string;
  line2: string;
  epochIso: string;
  source: 'live' | 'cached';
}

interface TleApiResponse {
  satelliteId?: number;
  line1?: string;
  line2?: string;
  date?: string;
}

const TLE_API_BASE = 'https://tle.ivanstanojevic.me/api/tle';
const REQUEST_TIMEOUT_MS = 6500;

async function fetchSingleTle(noradId: number): Promise<TleRecord | null> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${TLE_API_BASE}/${noradId}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as TleApiResponse;
    if (!data.line1 || !data.line2) return null;
    return {
      noradId,
      line1: data.line1.trim(),
      line2: data.line2.trim(),
      epochIso: data.date ?? new Date().toISOString(),
      source: 'live',
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Concurrently refreshes live TLE sets for tracked NORAD IDs.
 * Silently drops failed requests so bundled TLEs remain active with zero user disruption.
 */
export async function fetchLiveTles(noradIds: number[]): Promise<Map<number, TleRecord>> {
  const results = await Promise.allSettled(noradIds.map((id) => fetchSingleTle(id)));
  const updated = new Map<number, TleRecord>();
  for (const res of results) {
    if (res.status === 'fulfilled' && res.value) {
      updated.set(res.value.noradId, res.value);
    }
  }
  return updated;
}
