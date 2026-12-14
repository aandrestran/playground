import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { GET as getSpaceWeather } from './api/space-weather.ts';
import { GET as getPlanetaryEvents } from './api/planetary-events.ts';
import { GET as getWeather } from './api/weather.ts';

const LOCAL_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

interface CachedResponse {
  expiresAt: number;
  status: number;
  contentType: string;
  cacheControl: string;
  body: string;
}

interface MiddlewareReq {
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface MiddlewareRes {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
}

function terraLocalApiPlugin(): Plugin {
  const cache = new Map<string, CachedResponse>();

  const setCache = (key: string, entry: CachedResponse): void => {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, entry);
  };

  const handler = async (
    req: MiddlewareReq,
    res: MiddlewareRes,
    next: () => void,
  ): Promise<void> => {
    const rawUrl = req.url ?? '';
    const pathname = rawUrl.split('?')[0];

    let routeHandler: ((request: Request) => Promise<Response>) | null = null;
    if (pathname === '/api/space-weather') {
      routeHandler = () => getSpaceWeather();
    } else if (pathname === '/api/planetary-events') {
      routeHandler = () => getPlanetaryEvents();
    } else if (pathname === '/api/weather') {
      routeHandler = (request) => getWeather(request);
    } else {
      next();
      return;
    }

    const host =
      typeof req.headers?.host === 'string' && req.headers.host
        ? req.headers.host
        : '127.0.0.1:4173';
    const fullUrl = `http://${host}${rawUrl}`;
    const cacheKey = rawUrl;

    const cached = cache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.statusCode = cached.status;
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', cached.cacheControl);
      res.end(cached.body);
      return;
    }

    try {
      const webRes = await routeHandler(new Request(fullUrl, { method: 'GET' }));
      const body = await webRes.text();
      const contentType = webRes.headers.get('content-type') ?? 'application/json';
      const cacheControl = webRes.headers.get('cache-control') ?? 'public, max-age=300';

      if (webRes.ok) {
        setCache(cacheKey, {
          expiresAt: Date.now() + LOCAL_CACHE_TTL_MS,
          status: webRes.status,
          contentType,
          cacheControl,
          body,
        });
      }

      res.statusCode = webRes.status;
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', cacheControl);
      res.end(body);
    } catch {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Local API middleware upstream error' }));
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
  plugins: [react(), terraLocalApiPlugin()],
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
