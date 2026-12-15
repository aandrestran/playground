import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { textureVariants } from './scripts/textureVariants.ts';
import { GET as getSpaceWeather } from './api/space-weather.ts';
import { GET as getPlanetaryEvents } from './api/planetary-events.ts';
import { GET as getWeather } from './api/weather.ts';
import { GET as getPlaceSearch } from './api/place-search.ts';
import { GET as getPlaceDetails } from './api/place-details.ts';

const DEFAULT_LOCAL_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

interface CachedResponse {
  expiresAt: number;
  status: number;
  headers: [string, string][];
  body: string;
}

interface MiddlewareReq {
  url?: string;
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface MiddlewareRes {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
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

function terraLocalApiPlugin(): Plugin {
  const cache = new Map<string, CachedResponse>();
  const inFlight = new Map<string, Promise<CachedResponse>>();

  const setCache = (key: string, entry: CachedResponse): void => {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, entry);
  };

  const writeResponse = (res: MiddlewareRes, entry: CachedResponse, isHead: boolean): void => {
    res.statusCode = entry.status;
    for (const [name, value] of entry.headers) {
      res.setHeader(name, value);
    }
    res.end(isHead ? undefined : entry.body);
  };

  const handler = async (
    req: MiddlewareReq,
    res: MiddlewareRes,
    next: () => void,
  ): Promise<void> => {
    const rawUrl = req.url ?? '';
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, 'http://localhost');
    } catch {
      next();
      return;
    }

    const pathname = parsedUrl.pathname;
    let routeHandler: ((request: Request) => Promise<Response>) | null = null;
    if (pathname === '/api/space-weather') {
      routeHandler = (request) => getSpaceWeather(request);
    } else if (pathname === '/api/planetary-events') {
      routeHandler = (request) => getPlanetaryEvents(request);
    } else if (pathname === '/api/weather') {
      routeHandler = (request) => getWeather(request);
    } else if (pathname === '/api/place-search') {
      routeHandler = (request) => getPlaceSearch(request);
    } else if (pathname === '/api/place-details') {
      routeHandler = (request) => getPlaceDetails(request);
    } else {
      next();
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }
    const isHead = method === 'HEAD';
    const cacheKey = `${parsedUrl.pathname}${parsedUrl.search}`;

    const cached = cache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      writeResponse(res, cached, isHead);
      return;
    }

    try {
      let pending = inFlight.get(cacheKey);
      if (!pending) {
        const currentHandler = routeHandler;
        const fullUrl = parsedUrl.toString();
        pending = (async () => {
          const webRes = await currentHandler(new Request(fullUrl, { method: 'GET' }));
          const body = await webRes.text();
          const headers: [string, string][] = [];
          webRes.headers.forEach((value, key) => {
            headers.push([key, value]);
          });
          if (!webRes.headers.has('content-type') && body.length > 0) {
            headers.push(['content-type', 'application/json']);
          }
          const ttlMs = parseCacheTtlMs(webRes.headers.get('cache-control'));
          const entry: CachedResponse = {
            expiresAt: Date.now() + ttlMs,
            status: webRes.status,
            headers,
            body,
          };
          if (ttlMs > 0 && (webRes.ok || webRes.status === 308)) {
            setCache(cacheKey, entry);
          }
          return entry;
        })().finally(() => {
          inFlight.delete(cacheKey);
        });
        inFlight.set(cacheKey, pending);
      }

      const entry = await pending;
      writeResponse(res, entry, isHead);
    } catch {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(isHead ? undefined : JSON.stringify({ error: 'Local API middleware upstream error' }));
    }
  };

  return {
    name: 'terra-local-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handler(req as unknown as MiddlewareReq, res as unknown as MiddlewareRes, next);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        void handler(req as unknown as MiddlewareReq, res as unknown as MiddlewareRes, next);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), textureVariants(), terraLocalApiPlugin()],
  resolve: {
    alias: {
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-three', test: /node_modules[\\/]three/ },
            { name: 'vendor-ephemeris', test: /node_modules[\\/](astronomy-engine|satellite\.js)/ },
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)/ },
          ],
        },
      },
    },
  },
});
