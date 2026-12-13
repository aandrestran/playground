import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const NOAA_OVATION_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const NOAA_KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedSpaceWeather {
  expiresAt: number;
  body: string;
}

interface MiddlewareReq {
  url?: string;
}

interface MiddlewareRes {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
}

function spaceWeatherApiPlugin(): Plugin {
  let cache: CachedSpaceWeather | null = null;

  const handler = async (
    req: MiddlewareReq,
    res: MiddlewareRes,
    next: () => void,
  ): Promise<void> => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/api/space-weather') {
      next();
      return;
    }

    if (cache && Date.now() < cache.expiresAt) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.end(cache.body);
      return;
    }

    try {
      const [ovRes, kpRes] = await Promise.all([
        fetch(NOAA_OVATION_URL, { signal: AbortSignal.timeout(10000) }),
        fetch(NOAA_KP_URL, { signal: AbortSignal.timeout(10000) }),
      ]);

      const ovRaw = ovRes.ok ? ((await ovRes.json()) as Record<string, unknown>) : null;
      const kpRaw = kpRes.ok ? ((await kpRes.json()) as unknown[]) : null;

      let ovation: Record<string, unknown> | null = null;
      if (ovRaw && Array.isArray(ovRaw.coordinates)) {
        const active: [number, number, number][] = [];
        for (const pt of ovRaw.coordinates as unknown[]) {
          if (Array.isArray(pt) && pt.length >= 3 && Number(pt[2]) > 0) {
            active.push([Number(pt[0]), Number(pt[1]), Math.round(Number(pt[2]))]);
          }
        }
        ovation = {
          'Observation Time': ovRaw['Observation Time'] ?? new Date().toISOString(),
          'Forecast Time': ovRaw['Forecast Time'] ?? new Date().toISOString(),
          coordinates: active,
        };
      }

      const kp = Array.isArray(kpRaw) && kpRaw.length > 0 ? [kpRaw[kpRaw.length - 1]] : null;
      if (!ovation && !kp) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'NOAA SWPC upstream unavailable' }));
        return;
      }

      const body = JSON.stringify({ ovation, kp, fetchedAtIso: new Date().toISOString() });
      cache = { body, expiresAt: Date.now() + CACHE_TTL_MS };
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.end(body);
    } catch {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'NOAA SWPC upstream unavailable' }));
    }
  };

  return {
    name: 'terra-space-weather-api',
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
  plugins: [react(), spaceWeatherApiPlugin()],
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
    chunkSizeWarningLimit: 900,
  },
});
