/**
 * Readers for untrusted JSON, shared by the API routes and the browser services. Each returns null
 * for a value it cannot read; none supplies a default.
 */

/** A JSON object, or null for anything else (arrays included). */
export function record(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

/** A non-blank string, trimmed, or null. */
export function optionalString(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

/** A finite number, from a number or a numeric string, or null. */
export function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A finite JSON number, or null. Unlike toFiniteNumber, a numeric string is not a number here. */
export function jsonNumber(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/**
 * A provider timestamp as a UTC ISO string, or null when that isn't possible. A zoned input is used
 * as-is. A zone-less wall-clock input needs its UTC offset (0 for a provider that reports UTC), so
 * without one it is null rather than guessed.
 */
export function normalizeUtcIso(raw: unknown, utcOffsetSeconds: number | null): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim().replace(' ', 'T');
  const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed);
  if (!hasZone && (utcOffsetSeconds === null || !Number.isFinite(utcOffsetSeconds))) return null;
  const parsed = Date.parse(hasZone ? trimmed : `${trimmed}Z`);
  if (!Number.isFinite(parsed)) return null;
  const offsetMs = hasZone ? 0 : (utcOffsetSeconds ?? 0) * 1000;
  return new Date(parsed - offsetMs).toISOString();
}
