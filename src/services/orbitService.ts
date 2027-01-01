import { nowMs } from '../../api/_lib/clock.js';
import { fetchJson } from '../../api/_lib/http.js';
import { optionalString, record } from '../../api/_lib/json.js';
import { ORBIT_NORAD_IDS, celestrakOrbitUrl, parseOrbit, type OrbitRecord } from '../../api/_lib/orbitCore.js';

const SAME_ORIGIN_ORBITS_URL = '/api/orbits';
const REQUEST_TIMEOUT_MS = 8000;

/**
 * Hands over each satellite's current orbit record: first those the cached `/api/orbits` route could read,
 * then any it could not, straight from CelesTrak. A satellite neither has keeps the orbit it is on.
 */
export async function fetchLiveOrbits(onOrbits: (orbits: OrbitRecord[]) => void): Promise<void> {
  const body = record(await fetchJson(SAME_ORIGIN_ORBITS_URL, { timeoutMs: REQUEST_TIMEOUT_MS }));
  const rows: unknown[] = Array.isArray(body?.orbits) ? body.orbits : [];
  // By the later of the two clocks: to a visitor's that runs days slow, every record would seem dated ahead.
  const now = Math.max(nowMs(), Date.parse(optionalString(body?.fetchedAtIso) ?? '') || 0);
  const fromRoute = ORBIT_NORAD_IDS.flatMap(
    (id) => parseOrbit(rows.find((row) => record(row)?.NORAD_CAT_ID === id), id, now) ?? [],
  );
  onOrbits(fromRoute);

  const missing = ORBIT_NORAD_IDS.filter((id) => !fromRoute.some((orbit) => orbit.NORAD_CAT_ID === id));
  if (missing.length === 0) return;
  const direct = await Promise.all(
    missing.map(async (id) =>
      parseOrbit(await fetchJson(celestrakOrbitUrl(id), { timeoutMs: REQUEST_TIMEOUT_MS }), id, now),
    ),
  );
  onOrbits(direct.filter((orbit) => orbit !== null));
}
