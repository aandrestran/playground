/**
 * Serves the Vercel Functions in api/ from `npm run dev` and `vite preview`, the way Vercel routes them:
 * GET /api/<path> runs the GET export of api/<path>.ts (or api/<path>/index.ts). Names that start with
 * anything but a letter or digit, such as api/_lib/, are not routes. A new route file needs no edit here.
 */
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isRunnableDevEnvironment, runnerImport, type Logger, type Plugin } from 'vite';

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

function parseCacheTtlMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_LOCAL_CACHE_TTL_MS;
  if (/\bno-store\b/i.test(cacheControl)) return 0;
  const sMaxAge = cacheControl.match(/\bs-maxage=(\d+)/i);
  if (sMaxAge) return Number(sMaxAge[1]) * 1000;
  const maxAge = cacheControl.match(/\bmax-age=(\d+)/i);
  if (maxAge) return Number(maxAge[1]) * 1000;
  return DEFAULT_LOCAL_CACHE_TTL_MS;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function apiMiddleware(root: string, load: LoadRoute, logger: Logger) {
  const apiDir = path.join(root, 'api');
  const cache = new Map<string, Answer>();
  const inFlight = new Map<string, Promise<Answer>>();

  const errorAnswer = (status: number, error: string): Answer => ({
    expiresAt: 0,
    status,
    headers: [
      ['content-type', 'application/json'],
      ['cache-control', 'no-store'],
    ],
    body: JSON.stringify({ error }),
  });

  async function run(file: string, url: URL): Promise<Answer> {
    const name = path.relative(root, file);
    let route: RouteModule;
    try {
      route = await load(file);
    } catch (error) {
      logger.error(`[local-api] ${name} failed to load: ${(error as Error)?.stack ?? error}`, { timestamp: true });
      return errorAnswer(500, `${name} failed to load: ${errorMessage(error)}`);
    }
    const handler = route.GET;
    if (typeof handler !== 'function') return errorAnswer(405, `${name} has no GET export`);

    let response: Response;
    try {
      response = await handler(new Request(url.href, { method: 'GET' }));
    } catch (error) {
      logger.error(`[local-api] ${name} threw: ${(error as Error)?.stack ?? error}`, { timestamp: true });
      return errorAnswer(500, `${name} threw: ${errorMessage(error)}`);
    }

    const body = await response.text();
    const headers: [string, string][] = [];
    response.headers.forEach((value, key) => headers.push([key, value]));
    if (!response.headers.has('content-type') && body.length > 0) headers.push(['content-type', 'application/json']);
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
    const method = (req.method ?? 'GET').toUpperCase();
    const isHead = method === 'HEAD';
    if (!file) {
      // Module URLs such as /api/_lib/http.ts are the dev server's to answer; a route-shaped path is not.
      if (/^\/api\/[\w/-]+$/.test(url.pathname)) {
        const error = /\/_/.test(url.pathname)
          ? `No route: names in api/ that start with _ are not routes, as on Vercel`
          : `No route: there is no api${url.pathname.slice(4)}.ts`;
        write(res, errorAnswer(404, error), isHead);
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

    // Like Vercel's CDN, keep cacheable answers for their s-maxage.
    const key = `${url.pathname}${url.search}`;
    const cached = cache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      write(res, cached, isHead);
      return;
    }
    let pending = inFlight.get(key);
    if (!pending) {
      pending = run(file, url).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    const answer = await pending;
    const cacheable = (answer.status >= 200 && answer.status < 300) || answer.status === 308;
    if (cacheable && answer.expiresAt > Date.now()) {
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
      if (!res.headersSent) write(res, errorAnswer(500, errorMessage(error)), false);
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
