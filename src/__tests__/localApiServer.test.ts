/**
 * The local API server's middleware (scripts/localApi.ts), driven with fake requests: what it answers in each
 * provider mode, and when it reuses a cached answer. It runs the real routes in api/ from a scratch project
 * whose api/ holds empty stand-ins, and the live providers are a fake, so nothing leaves the machine.
 */
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FSWatcher, Logger } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EONET_STORMS_URL, EONET_WILDFIRES_URL, USGS_QUAKES_URL } from '../../api/_lib/planetaryEventsCore';
import { NOAA_KP_URL, NOAA_OVATION_URL } from '../../api/_lib/spaceWeatherCore';
import {
  apiMiddleware,
  ERROR_HEADER,
  forgetAnswersOnApiEdits,
  MISSING_HEADER,
  PROVIDERS_HEADER,
  RECORDINGS_HEADER,
  type ApiMiddleware,
} from '../../scripts/localApi';
import { recordingFetch } from '../../scripts/providerRecordings';

vi.mock('@vercel/functions', () => ({ metric: vi.fn() }));

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const REPLAY = { [PROVIDERS_HEADER]: 'replay' };

/** What the live providers answer; each test sets it. The server's fetch switch wraps this global fetch. */
let liveProviders: (url: string) => Promise<Response> = async (url) => {
  throw new TypeError(`no live provider for ${url}`);
};
globalThis.fetch = (input) => liveProviders(input instanceof Request ? input.url : String(input));

/** Live feed answers, slow enough that a second request arrives while the first is still waiting. */
const LIVE_FEEDS: Record<string, unknown> = {
  [USGS_QUAKES_URL]: {
    features: [{ id: 'live-1', properties: { mag: 5.1, place: 'LIVE QUAKE', time: 1765900000000 }, geometry: { coordinates: [1, 2, 10] } }],
  },
  [EONET_STORMS_URL]: { events: [] },
  [EONET_WILDFIRES_URL]: { events: [] },
  [NOAA_OVATION_URL]: { 'Observation Time': 'LIVE OVATION', 'Forecast Time': 'LIVE OVATION', coordinates: [[1, 60, 7]] },
  [NOAA_KP_URL]: [{ time_tag: '2026-12-18T00:00:00', Kp: 3 }],
};
const liveFeeds = async (url: string): Promise<Response> => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (!(url in LIVE_FEEDS)) throw new TypeError(`unexpected live fetch: ${url}`);
  return Response.json(LIVE_FEEDS[url]);
};

const logger = { info: vi.fn(), warn: vi.fn(), warnOnce: vi.fn(), error: vi.fn() } as unknown as Logger;

type RouteModule = { GET?: (request: Request) => Response | Promise<Response> };
const roots: string[] = [];

/** A scratch project: empty stand-ins in api/ (so routes resolve) plus `files`. Removed after each test. */
function project(files: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'terra-local-api-'));
  roots.push(root);
  const standIns = { 'api/weather.ts': '', 'api/planetary-events.ts': '', 'api/space-weather.ts': '' };
  for (const [name, text] of Object.entries({ ...standIns, ...files })) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

/** The server for `root`, running the repo's real route for each stand-in unless `fakes` has one. */
function server(root: string, fakes: Record<string, RouteModule> = {}): ApiMiddleware {
  return apiMiddleware(
    root,
    async (file) => fakes[path.relative(path.join(root, 'api'), file)] ?? (import(path.join(REPO, 'api', path.relative(path.join(root, 'api'), file))) as Promise<RouteModule>),
    logger,
  );
}

interface Reply {
  status: number;
  headers: Record<string, string>;
  body: string;
}

function get(api: ApiMiddleware, url: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const reply: Reply = { status: 200, headers: {}, body: '' };
    const res = {
      headersSent: false,
      set statusCode(status: number) {
        reply.status = status;
      },
      setHeader(name: string, value: string) {
        reply.headers[name.toLowerCase()] = String(value);
      },
      end(body?: string) {
        reply.body = body ?? '';
        res.headersSent = true;
        resolve(reply);
      },
    };
    api({ url, method: 'GET', headers } as unknown as IncomingMessage, res as unknown as ServerResponse, () =>
      reject(new Error(`${url} was passed on to the next middleware`)),
    );
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('live feeds offline', () => {
  it.each(['planetary-events', 'space-weather'])(
    'a replay request for /api/%s never gets what a live request is still fetching',
    async (route) => {
      liveProviders = liveFeeds;
      const api = server(project());
      const live = get(api, `/api/${route}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      const replay = await get(api, `/api/${route}`, REPLAY);
      expect(replay.status, replay.body).toBe(502);
      expect(replay.headers[PROVIDERS_HEADER]).toBe('replay');
      expect(replay.body).not.toContain('LIVE');
      const liveReply = await live;
      expect(liveReply.status).toBe(200);
      expect(liveReply.body).toContain('LIVE');
    },
  );

  it('a live request that arrives with a replay one still reaches the live providers', async () => {
    liveProviders = liveFeeds;
    const api = server(project());
    const [replay, live] = await Promise.all([get(api, '/api/planetary-events', REPLAY), get(api, '/api/planetary-events')]);
    expect(replay.status).toBe(502);
    expect(live.status, live.body).toBe(200);
    expect(live.body).toContain('LIVE QUAKE');
  });
});

describe('provider recordings that cannot be read', () => {
  it.each([
    ['not JSON', '{', /broken\.json is not valid JSON/],
    ['not a recording', '{"notes": "mine"}', /broken\.json is not a provider recording/],
  ])('fail a replayed route in replay mode, naming the file, when one is %s', async (_kind, text, error) => {
    const root = project({ 'tests/fixtures/providers/api.open-meteo.com/broken.json': text });
    const reply = await get(server(root), '/api/weather?lat=48.9&lon=2.4', REPLAY);
    expect(reply.status).toBe(500);
    expect(reply.headers[PROVIDERS_HEADER]).toBe('replay');
    expect(JSON.parse(reply.body).error).toMatch(error);
    expect(reply.headers[ERROR_HEADER]).toMatch(error); // drive reads it there: a browser may drop the body
  });

  it('are never half written: a recording is moved into place whole', async () => {
    const dir = path.join(project(), 'recordings');
    const record = recordingFetch(async () => Response.json({ ok: true }), dir, () => {});
    await record('https://provider.example/answer?q=1');
    expect(readdirSync(path.join(dir, 'provider.example'))).toEqual([expect.stringMatching(/^answer_q=1-[0-9a-f]{10}\.json$/)]);
  });
});

describe('the recordings an answer names', () => {
  const PARIS = 'https://provider.example/page/Paris?redirect=true';
  const recordingOf = (url: string, name: string) => JSON.stringify({ url, status: 200, contentType: 'application/json', body: { name } });
  /** A route that reads Paris's page, then one URL that fails, as a route with an optional provider does. */
  const probe: RouteModule = {
    GET: async () => {
      const page: unknown = await (await fetch(PARIS)).json();
      const other = await fetch('https://provider.example/busy').catch(() => null);
      return Response.json({ page, other: other?.status ?? null });
    },
  };

  it('in replay mode are exactly the recordings the route read, whatever else is recorded', async () => {
    const root = project({
      'api/probe.ts': '',
      'tests/fixtures/providers/provider.example/paris.json': recordingOf(PARIS, 'Paris'),
      'tests/fixtures/providers/provider.example/paris-texas.json': recordingOf('https://provider.example/page/Paris%2C_Texas?redirect=true', 'Paris, Texas'),
    });
    const reply = await get(server(root, { 'probe.ts': probe }), '/api/probe', REPLAY);
    expect(reply.status, reply.body).toBe(200);
    expect(reply.headers[RECORDINGS_HEADER]).toBe(PARIS);
    expect(reply.headers[MISSING_HEADER]).toBe('https://provider.example/busy');
  });

  it('in record mode are the recordings saved before the answer was sent, and not a provider error', async () => {
    vi.stubEnv('TERRA_PROVIDERS', 'record');
    liveProviders = async (url) => (url === PARIS ? Response.json({ name: 'Paris' }) : new Response('busy', { status: 503 }));
    const root = project({ 'api/probe.ts': '' });
    const reply = await get(server(root, { 'probe.ts': probe }), '/api/probe');
    expect(reply.headers[PROVIDERS_HEADER]).toBe('record');
    expect(reply.headers[RECORDINGS_HEADER]).toBe(PARIS);
    expect(readdirSync(path.join(root, 'tests/fixtures/providers/provider.example'))).toEqual([expect.stringMatching(/^page_Paris_redirect=true-/)]);
  });
});

describe('cached answers', () => {
  it('are forgotten when a file under api/ changes, so the next request runs the edited route', async () => {
    let version = 1;
    const root = project({ 'api/counter.ts': '' });
    const counter: RouteModule = {
      GET: () => Response.json({ version }, { headers: { 'cache-control': 'public, s-maxage=3600' } }),
    };
    const api = server(root, { 'counter.ts': counter });
    const watcher = new EventEmitter();
    forgetAnswersOnApiEdits(watcher as unknown as FSWatcher, root, api);
    const answered = async () => JSON.parse((await get(api, '/api/counter')).body) as { version: number };

    expect(await answered()).toEqual({ version: 1 });
    version = 2;
    expect(await answered()).toEqual({ version: 1 }); // kept for its s-maxage, as Vercel's CDN does
    watcher.emit('all', 'change', path.join(root, 'src', 'App.tsx'));
    expect(await answered()).toEqual({ version: 1 });
    watcher.emit('all', 'change', path.join(root, 'api', '_lib', 'http.ts'));
    expect(await answered()).toEqual({ version: 2 });
  });

  it('are not refilled by a route that was still running when a file under api/ changed', async () => {
    let version = 1;
    let started = (): void => {};
    let finish = (): void => {};
    const running = new Promise<void>((resolve) => (started = resolve));
    const root = project({ 'api/counter.ts': '' });
    const counter: RouteModule = {
      GET: async () => {
        const seen = version;
        if (seen === 1) {
          started();
          await new Promise<void>((resolve) => (finish = resolve));
        }
        return Response.json({ version: seen }, { headers: { 'cache-control': 'public, s-maxage=3600' } });
      },
    };
    const api = server(root, { 'counter.ts': counter });
    const watcher = new EventEmitter();
    forgetAnswersOnApiEdits(watcher as unknown as FSWatcher, root, api);
    const answered = async () => JSON.parse((await get(api, '/api/counter')).body) as { version: number };

    const first = answered();
    await running;
    version = 2;
    watcher.emit('all', 'change', path.join(root, 'api', 'counter.ts'));
    finish();
    expect(await first).toEqual({ version: 1 });
    expect(await answered()).toEqual({ version: 2 });
  });
});

describe('headers', () => {
  it('are named as the browser tests and npm run drive read them (tests/e2e/helpers.py)', () => {
    const helpers = readFileSync(path.join(REPO, 'tests/e2e/helpers.py'), 'utf8');
    expect(helpers).toContain(`PROVIDERS_HEADER = "${PROVIDERS_HEADER}"`);
    expect(helpers).toContain(`MISSING_RECORDINGS_HEADER = "${MISSING_HEADER}"`);
    expect(helpers).toContain(`RECORDINGS_HEADER = "${RECORDINGS_HEADER}"`);
    expect(helpers).toContain(`SERVER_ERROR_HEADER = "${ERROR_HEADER}"`);
  });
});
