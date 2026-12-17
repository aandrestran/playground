/** The local API server (scripts/localApi.ts). */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { routeFile } from '../../scripts/localApi';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const API_DIR = path.join(ROOT, 'api');

describe('local API routes', () => {
  it('runs api/<name>.ts for /api/<name>, as Vercel does, so a new route file needs no list', () => {
    for (const name of readdirSync(API_DIR).filter((n) => n.endsWith('.ts'))) {
      expect(routeFile(API_DIR, `/api/${name.slice(0, -3)}`)).toBe(path.join(API_DIR, name));
    }
    for (const notRoute of ['/api/_lib/http', '/api/weather.ts', '/api/missing', '/api/../vite.config', '/api/', '/weather']) {
      expect(routeFile(API_DIR, notRoute), notRoute).toBeNull();
    }
  });
});
