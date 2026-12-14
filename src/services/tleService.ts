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

export function verifyTleChecksum(line: string): boolean {
  if (line.length !== 69) return false;
  const expected = line.charCodeAt(68) - 48;
  if (expected < 0 || expected > 9) return false;

  let sum = 0;
  for (let i = 0; i < 68; i++) {
    const code = line.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      sum += code - 48;
    } else if (code === 45) {
      // '-' counts as 1 per NORAD TLE checksum specification
      sum += 1;
    }
  }
  return sum % 10 === expected;
}

export function parseTleEpochIso(line1: string): string | null {
  if (line1.length < 32) return null;
  const yyStr = line1.slice(18, 20).trim();
  const doyStr = line1.slice(20, 32).trim();
  if (!/^\d{2}$/.test(yyStr)) return null;
  const yy = Number.parseInt(yyStr, 10);
  const doy = Number(doyStr);
  if (!Number.isFinite(doy) || doy < 1 || doy >= 367) return null;

  const fullYear = yy >= 57 ? 1900 + yy : 2000 + yy;
  const jan1Ms = Date.UTC(fullYear, 0, 1);
  const epochMs = jan1Ms + (doy - 1) * 86_400_000;
  if (!Number.isFinite(epochMs)) return null;
  return new Date(epochMs).toISOString();
}

export function validateAndParseTle(
  expectedNoradId: number,
  line1Raw: string,
  line2Raw: string,
  apiDateIso?: string,
): TleRecord | null {
  const line1 = line1Raw.trim();
  const line2 = line2Raw.trim();
  if (line1.length !== 69 || line2.length !== 69) return null;
  if (!line1.startsWith('1 ') || !line2.startsWith('2 ')) return null;
  if (!verifyTleChecksum(line1) || !verifyTleChecksum(line2)) return null;

  const satNum1 = Number.parseInt(line1.slice(2, 7).trim(), 10);
  const satNum2 = Number.parseInt(line2.slice(2, 7).trim(), 10);
  if (satNum1 !== expectedNoradId || satNum2 !== expectedNoradId) return null;

  const parsedEpochIso = parseTleEpochIso(line1);
  let epochIso = parsedEpochIso;
  if (!epochIso && typeof apiDateIso === 'string') {
    const ms = Date.parse(apiDateIso);
    if (Number.isFinite(ms)) epochIso = new Date(ms).toISOString();
  }
  if (!epochIso) return null;

  return {
    noradId: expectedNoradId,
    line1,
    line2,
    epochIso,
    source: 'live',
  };
}

async function fetchSingleTle(noradId: number): Promise<TleRecord | null> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${TLE_API_BASE}/${noradId}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const data = (await res.json()) as TleApiResponse;
    if (typeof data.line1 !== 'string' || typeof data.line2 !== 'string') return null;
    if (data.satelliteId !== undefined && Number(data.satelliteId) !== noradId) return null;
    return validateAndParseTle(noradId, data.line1, data.line2, data.date);
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timeout);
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
