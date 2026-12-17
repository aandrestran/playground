/**
 * Serves the Vercel Functions in api/ from `npm run dev` and `vite preview`, the way Vercel routes them:
 * GET /api/<path> runs the GET export of api/<path>.ts (or api/<path>/index.ts). Names that start with
 * anything but a letter or digit, such as api/_lib/, are not routes. A new route file needs no edit here.
 *
 * Providers: a request with `x-terra-providers: replay` (the browser tests and `npm run drive` send it when
 * offline) answers from the recordings in tests/fixtures/providers/ (scripts/providerRecordings.ts).
 * TERRA_PROVIDERS=replay or =record in the server's environment does the same for every request, or saves
 * each live answer there. Every /api/ answer names its mode in `x-terra-providers` and lists any provider
 * URL it had no recording for in `x-terra-missing-recordings`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isRunnableDevEnvironment, runnerImport, type Logger, type Plugin } from 'vite';
import {
  PROVIDER_MODES,
  RECORDINGS_DIR,
  readRecordings,
  recordingFetch,
  replayFetch,
  type FetchFn,
  type ProviderMode,
} from './providerRecordings.ts';

/** On a request, `replay` asks for recorded providers. On an answer, the mode that served it. */
export const PROVIDERS_HEADER = 'x-terra-providers';
/** On an answer: the provider URLs that had no recording, separated by spaces. */
export const MISSING_HEADER = 'x-terra-missing-recordings';

/**
 * Live feeds change by the minute and the app drops old events, so a recording would go stale. Offline,
 * these routes find their providers unreachable, as the browser tests always have; recording skips them.
 */
const LIVE_FEED_ROUTES = new Set(['planetary-events', 'space-weather']);

const unreachable: FetchFn = async (input) => {
  throw new TypeError(`fetch failed: ${String(input)} is a live feed, which is never recorded`);
};

const DEFAULT_LOCAL_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

interface RouteModule {
  GET?: (request: Request) => Response | Promise<Response>;
}

type LoadRoute = (file: string) => Promise<RouteModule>;

interface Answer {
  expiresAt: number;
  status: number;
  headers: [string, string][];
  body: string;
}

/** The file Vercel would run for `pathname`, or null when there is none. */
export function routeFile(apiDir: string, pathname: string): string | null {
  const match = /^\/api\/([A-Za-z0-9][\w-]*(?:\/[A-Za-z0-9][\w-]*)*)$/.exec(pathname);
  if (!match) return null;
  for (const candidate of [`${match[1]}.ts`, `${match[1]}/index.ts`]) {
    const file = path.join(apiDir, candidate);
    if (existsSync(file)) return file;
  }
  return null;
}

/** TERRA_PROVIDERS, checked: a typo fails the server's start instead of quietly going live. */
export function serverProviderMode(value = process.env.TERRA_PROVIDERS): ProviderMode {
  if (!value) return 'live';
  if ((PROVIDER_MODES as readonly string[]).includes(value)) return value as ProviderMode;
  throw new Error(`TERRA_PROVIDERS=${value}: use ${PROVIDER_MODES.join(', ')}`);
}

function parseCacheTtlMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_LOCAL_CACHE_TTL_MS;
  if (/\bno-store\b/i.test(cacheControl)) return 0;
  const sMaxAge = cacheControl.match(/\bs-maxage=(\d+)/i);
  if (sMaxAge) return Number(sMaxAge[1]) * 1000;
  const maxAge = cacheControl.match(/\bmax-age=(\d+)/i);
  if (maxAge) return Number(maxAge[1]) * 1000;
  return DEFAULT_LOCAL_CACHE_TTL_MS;
}

interface FetchSwitch {
  live: FetchFn;
  current: AsyncLocalStorage<FetchFn>;
}

const FETCH_SWITCH = Symbol.for('terra.local-api.fetch-switch');

/**
 * The routes reach providers through the global fetch (api/_lib/http.ts). Replace it once with one that uses
 * the fetch of the request being served, so requests in different modes can run at the same time. It lives
 * on globalThis, so a reloaded config reuses it instead of wrapping fetch twice.
 */
function fetchSwitch(): FetchSwitch {
  const holder = globalThis as typeof globalThis & { [FETCH_SWITCH]?: FetchSwitch };
  if (!holder[FETCH_SWITCH]) {
    const live: FetchFn = globalThis.fetch.bind(globalThis);
    const current = new AsyncLocalStorage<FetchFn>();
    globalThis.fetch = (input, init) => (current.getStore() ?? live)(input, init);
    holder[FETCH_SWITCH] = { live, current };
  }
  return holder[FETCH_SWITCH];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function apiMiddleware(root: string, load: LoadRoute, logger: Logger) {
  const apiDir = path.join(root, 'api');
  const recordingsDir = path.join(root, RECORDINGS_DIR);
  const serverMode = serverProviderMode();
  const fetches = fetchSwitch();
  const cache = new Map<string, Answer>();
  const inFlight = new Map<string, Promise<Answer>>();
  const reportedMissing = new Set<string>();

  const errorAnswer = (status: number, error: string, mode: ProviderMode): Answer => ({
    expiresAt: 0,
    status,
    headers: [
      ['content-type', 'application/json'],
      ['cache-control', 'no-store'],
      [PROVIDERS_HEADER, mode],
    ],
    body: JSON.stringify({ error }),
  });

  const reportMissing = (url: string): void => {
    if (reportedMissing.has(url)) return;
    reportedMissing.add(url);
    logger.warn(`[local-api] no recording for ${url}, so the route saw it as unreachable`, { timestamp: true });
  };

  async function run(file: string, url: URL, mode: ProviderMode): Promise<Answer> {
    const name = path.relative(root, file);
    let route: RouteModule;
    try {
      route = await load(file);
    } catch (error) {
      logger.error(`[local-api] ${name} failed to load: ${(error as Error)?.stack ?? error}`, { timestamp: true });
      return errorAnswer(500, `${name} failed to load: ${errorMessage(error)}`, mode);
    }
    const handler = route.GET;
    if (typeof handler !== 'function') return errorAnswer(405, `${name} has no GET export`, mode);

    const missing = new Set<string>();
    const feed = LIVE_FEED_ROUTES.has(path.relative(apiDir, file).replace(/\.ts$/, ''));
    let providerFetch: FetchFn | undefined;
    if (mode === 'replay') {
      providerFetch = feed
        ? unreachable
        : replayFetch(readRecordings(recordingsDir), (providerUrl) => {
            missing.add(providerUrl);
            reportMissing(providerUrl);
          });
    } else if (mode === 'record' && !feed) {
      providerFetch = recordingFetch(fetches.live, recordingsDir, (message) =>
        logger.info(`[local-api] ${message}`, { timestamp: true }),
      );
    }

    let response: Response;
    try {
      const request = new Request(url.href, { method: 'GET' });
      response = await (providerFetch ? fetches.current.run(providerFetch, () => handler(request)) : handler(request));
    } catch (error) {
      logger.error(`[local-api] ${name} threw: ${(error as Error)?.stack ?? error}`, { timestamp: true });
      return errorAnswer(500, `${name} threw: ${errorMessage(error)}`, mode);
    }

    const body = await response.text();
    const headers: [string, string][] = [];
    response.headers.forEach((value, key) => headers.push([key, value]));
    if (!response.headers.has('content-type') && body.length > 0) headers.push(['content-type', 'application/json']);
    headers.push([PROVIDERS_HEADER, mode]);
    if (missing.size > 0) headers.push([MISSING_HEADER, [...missing].join(' ')]);
    const ttlMs = parseCacheTtlMs(response.headers.get('cache-control'));
    return { expiresAt: Date.now() + ttlMs, status: response.status, headers, body };
  }

  function write(res: ServerResponse, answer: Answer, isHead: boolean): void {
    res.statusCode = answer.status;
    for (const [name, value] of answer.headers) res.setHeader(name, value);
    res.end(isHead ? undefined : answer.body);
  }

  async function handle(req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? '', 'http://localhost');
    } catch {
      next();
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      next();
      return;
    }
    const file = routeFile(apiDir, url.pathname);
    const mode: ProviderMode = req.headers[PROVIDERS_HEADER] === 'replay' ? 'replay' : serverMode;
    const method = (req.method ?? 'GET').toUpperCase();
    const isHead = method === 'HEAD';
    if (!file) {
      // Module URLs such as /api/_lib/http.ts are the dev server's to answer; a route-shaped path is not.
      if (/^\/api\/[\w/-]+$/.test(url.pathname)) {
        const error = /\/_/.test(url.pathname)
          ? `No route: names in api/ that start with _ are not routes, as on Vercel`
          : `No route: there is no api${url.pathname.slice(4)}.ts`;
        write(res, errorAnswer(404, error, mode), isHead);
      } else {
        next();
      }
      return;
    }
    if (method !== 'GET' && !isHead) {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    // Like Vercel's CDN, keep cacheable live answers for their s-maxage. Recorded answers are read fresh.
    const key = `${mode} ${url.pathname}${url.search}`;
    const cached = cache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      write(res, cached, isHead);
      return;
    }
    let pending = inFlight.get(key);
    if (!pending) {
      pending = run(file, url, mode).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    const answer = await pending;
    const cacheable = (answer.status >= 200 && answer.status < 300) || answer.status === 308;
    if (mode === 'live' && cacheable && answer.expiresAt > Date.now()) {
      if (cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(key, answer);
    }
    write(res, answer, isHead);
  }

  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    handle(req, res, next).catch((error: unknown) => {
      logger.error(`[local-api] ${req.url}: ${(error as Error)?.stack ?? error}`, { timestamp: true });
      if (!res.headersSent) write(res, errorAnswer(500, errorMessage(error), 'live'), false);
    });
  };
}

export function localApi(): Plugin {
  return {
    name: 'terra-local-api',
    configureServer(server) {
      const ssr = server.environments.ssr;
      if (!isRunnableDevEnvironment(ssr)) throw new Error('terra-local-api: the dev server has no runnable ssr environment');
      // The ssr environment's module graph sees edits to api/, so the next request runs the new code.
      server.middlewares.use(apiMiddleware(server.config.root, (file) => ssr.runner.import(file), server.config.logger));
    },
    configurePreviewServer(server) {
      const loaded = new Map<string, Promise<RouteModule>>();
      const load: LoadRoute = (file) => {
        let route = loaded.get(file);
        if (!route) {
          route = runnerImport<RouteModule>(file, { root: server.config.root, logLevel: 'error' }).then((r) => r.module);
          loaded.set(file, route);
        }
        return route;
      };
      server.middlewares.use(apiMiddleware(server.config.root, load, server.config.logger));
    },
  };
}
