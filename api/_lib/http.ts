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
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/**
 * GETs a JSON body: null when the request fails, times out, gets a non-2xx answer or the body is not
 * JSON, so a caller cannot read a failed call as an empty answer.
 */
export async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
