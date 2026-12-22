/**
 * The one helper that calls fetch (src/__tests__/sourceRules.test.ts checks). Every route and
 * service request goes through it, so these cases pin what a caller can rely on: any failure,
 * timeout or cancel resolves null, and a 404 counts as an answer only when the caller says so.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchJson, sanitizeHttpsUrl } from '../../../api/_lib/http';

const URL_A = 'https://api.example.com/a';

/** A fetch that never answers, and rejects as a real one does when its signal aborts. */
function hangingFetch() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  );
}

describe('fetchJson', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('resolves the parsed body of a 2xx answer and sends the given headers', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json([{ kp: 3 }]));
    expect(await fetchJson(URL_A, { timeoutMs: 1000, headers: { Accept: 'application/json' } })).toEqual([{ kp: 3 }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(URL_A);
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ Accept: 'application/json' });
  });

  it('resolves null on a non-2xx answer and releases its body', async () => {
    let released = false;
    const body = new ReadableStream({
      cancel() {
        released = true;
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 503 }));
    expect(await fetchJson(URL_A, { timeoutMs: 1000 })).toBeNull();
    expect(released).toBe(true);
  });

  it('counts a 404 as a failure unless the caller accepts it as an answer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ missing: true }, { status: 404 }));
    expect(await fetchJson(URL_A, { timeoutMs: 1000 })).toBeNull();
    expect(await fetchJson(URL_A, { timeoutMs: 1000, acceptNotFound: true })).toEqual({ missing: true });
  });

  it('resolves null when the body is not JSON or the request fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('<html>Gateway</html>', { status: 200 }));
    expect(await fetchJson(URL_A, { timeoutMs: 1000 })).toBeNull();
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await fetchJson(URL_A, { timeoutMs: 1000 })).toBeNull();
  });

  it('gives up after timeoutMs and leaves no timer behind', async () => {
    vi.useFakeTimers();
    hangingFetch();
    let settled = false;
    const pending = fetchJson(URL_A, { timeoutMs: 5000 }).then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: 1 }));
    expect(await fetchJson(URL_A, { timeoutMs: 5000 })).toEqual({ ok: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops when the caller cancels, and sends nothing when it was cancelled already", async () => {
    const fetchMock = hangingFetch();
    const caller = new AbortController();
    const pending = fetchJson(URL_A, { timeoutMs: 60_000, signal: caller.signal });
    caller.abort();
    expect(await pending).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(await fetchJson(URL_A, { timeoutMs: 60_000, signal: caller.signal })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('sanitizeHttpsUrl', () => {
  it('drops a link that grows past 300 characters once its non-ASCII path is percent-encoded', () => {
    // 120 characters as the provider wrote it, 620 as a URL: the browser would drop what the route passed on.
    const raw = `https://example.com/${'\u043f'.repeat(100)}`;
    expect(raw.length).toBeLessThanOrEqual(300);
    expect(sanitizeHttpsUrl(raw)).toBeUndefined();

    const short = sanitizeHttpsUrl(`https://example.com/${'\u043f'.repeat(10)}`);
    expect(short).toBe(`https://example.com/${'%D0%BF'.repeat(10)}`);
    expect(sanitizeHttpsUrl(short)).toBe(short);
  });
});
