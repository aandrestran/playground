/** HTTP helpers shared by the API routes and the browser services. */

/**
 * An absolute https URL with a dotted host and no credentials, at most 300 characters, or
 * undefined. Every link taken from a provider's answer goes through here.
 */
export function sanitizeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 300) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) return undefined;
    if (parsed.username || parsed.password) return undefined;
    const href = parsed.toString(); // percent-encoding and punycode can make it longer than `raw`
    return href.length > 300 ? undefined : href;
  } catch {
    return undefined;
  }
}

export interface FetchJsonOptions {
  /** Give up after this long. */
  timeoutMs: number;
  /** The caller's own cancel, such as a newer search replacing this one. */
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Read a 404's body as an answer, for an API where "no such page" is a normal reply. */
  acceptNotFound?: boolean;
}

/**
 * GETs a JSON body, and the one place api/ and src/ call fetch (src/__tests__/sourceRules.test.ts
 * checks). Resolves null, never throws, when the request fails, times out or is cancelled, gets a
 * non-2xx answer (a 404 too, unless `acceptNotFound`) or the body is not JSON, so a caller cannot
 * read a failed call as an empty answer.
 */
export async function fetchJson(url: string, options: FetchJsonOptions): Promise<unknown> {
  const { timeoutMs, signal, headers, acceptNotFound = false } = options;
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const stop = () => controller.abort();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok && !(acceptNotFound && res.status === 404)) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}
