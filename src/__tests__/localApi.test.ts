/**
 * The local API server (scripts/localApi.ts) and the provider recordings it replays offline
 * (scripts/providerRecordings.ts, tests/fixtures/providers/). The route tests run the real handlers in api/
 * against the recordings, so a parser change shows up here in milliseconds, before the browser tests.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getPlaceDetails } from '../../api/place-details';
import { GET as getPlaceSearch } from '../../api/place-search';
import { GET as getWeather } from '../../api/weather';
import { routeFile, serverProviderMode } from '../../scripts/localApi';
import { RECORDINGS_DIR, readRecordings, recordingFile, replayFetch, type Recording } from '../../scripts/providerRecordings';
import { getLocationById } from '@/data/locations';
import { placeDetailsQueryString, placeDetailsRequestFor } from '@/services/placeDetailsService';

vi.mock('@vercel/functions', () => ({ metric: vi.fn() }));

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const API_DIR = path.join(ROOT, 'api');
const RECORDINGS = path.join(ROOT, RECORDINGS_DIR);

/** Replays the recordings into the global fetch the routes use; returns the URLs that had none. */
function replayProviders(): string[] {
  const missing: string[] = [];
  vi.stubGlobal('fetch', replayFetch(readRecordings(RECORDINGS), (url) => missing.push(url)));
  return missing;
}

function recorded(urlPrefix: string): Recording {
  const found = [...readRecordings(RECORDINGS).values()].filter((r) => r.url.startsWith(urlPrefix));
  expect(found.map((r) => r.url)).toHaveLength(1);
  return found[0];
}

describe('local API routes', () => {
  it('runs api/<name>.ts for /api/<name>, as Vercel does, so a new route file needs no list', () => {
    for (const name of readdirSync(API_DIR).filter((n) => n.endsWith('.ts'))) {
      expect(routeFile(API_DIR, `/api/${name.slice(0, -3)}`)).toBe(path.join(API_DIR, name));
    }
    for (const notRoute of ['/api/_lib/http', '/api/weather.ts', '/api/missing', '/api/../vite.config', '/api/', '/weather']) {
      expect(routeFile(API_DIR, notRoute), notRoute).toBeNull();
    }
  });

  it('checks TERRA_PROVIDERS, so a typo fails the server instead of quietly going live', () => {
    expect(serverProviderMode(undefined)).toBe('live');
    expect(serverProviderMode('')).toBe('live');
    expect(serverProviderMode('replay')).toBe('replay');
    expect(serverProviderMode('record')).toBe('record');
    expect(() => serverProviderMode('recorded')).toThrow('TERRA_PROVIDERS=recorded: use live, replay, record');
  });
});

describe('provider recordings', () => {
  it('are each filed under the name recordingFile gives their URL', () => {
    const files = readdirSync(RECORDINGS, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.json'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const { url } = JSON.parse(readFileSync(path.join(RECORDINGS, name), 'utf8')) as Recording;
      expect(path.relative(RECORDINGS, recordingFile(RECORDINGS, url))).toBe(name);
    }
  });

  it('fail a URL they do not hold the way an unreachable host does, and report it', async () => {
    const missing: string[] = [];
    const fetchReplay = replayFetch(new Map(), (url) => missing.push(url));
    await expect(fetchReplay('https://provider.example/none')).rejects.toThrow('no recording for https://provider.example/none');
    expect(missing).toEqual(['https://provider.example/none']);
  });
});

describe('routes against the recorded providers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('weather: /api/weather passes on what Open-Meteo sent for Paris', async () => {
    const missing = replayProviders();
    const res = await getWeather(new Request('http://localhost/api/weather?lat=48.9&lon=2.4'));
    expect(res.status).toBe(200);
    const body = await res.json();
    const sent = recorded('https://api.open-meteo.com/v1/forecast?latitude=48.9&longitude=2.4&').body as {
      current: Record<string, number>;
      daily: { time: string[] };
    };
    expect(body).toMatchObject({
      temperatureC: sent.current.temperature_2m,
      apparentTempC: sent.current.apparent_temperature,
      pressureHpa: sent.current.surface_pressure,
      cloudCoverPct: sent.current.cloud_cover,
      windSpeedKmh: sent.current.wind_speed_10m,
    });
    expect(body.dailyForecast).toHaveLength(sent.daily.time.length);
    expect(missing).toEqual([]);
  });

  it('search: /api/place-search finds Paris, France from the recorded geocoder and Wikipedia', async () => {
    const missing = replayProviders();
    const res = await getPlaceSearch(new Request('http://localhost/api/place-search?q=paris'));
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: { name: string; country?: string }[] };
    expect(results.some((r) => r.name === 'Paris' && r.country === 'France')).toBe(true);
    expect(missing).toEqual([]);
  });

  it('details: /api/place-details for the bundled Paris has the recorded article and Wikidata facts', async () => {
    const missing = replayProviders();
    const paris = getLocationById('paris');
    const query = paris && placeDetailsQueryString(placeDetailsRequestFor(paris));
    expect(query).toBeTruthy();
    const res = await getPlaceDetails(new Request(`http://localhost/api/place-details${query}`));
    expect(res.status).toBe(200);
    const { details } = (await res.json()) as { details: { extract?: string; facts?: { population?: number } } };
    const article = recorded('https://en.wikipedia.org/api/rest_v1/page/summary/Paris').body as { extract: string };
    expect(details.extract).toBe(article.extract.replace(/\s+/g, ' ').trim()); // Wikipedia sends no-break spaces
    expect(details.facts?.population).toBeGreaterThan(1_000_000);
    expect(missing).toEqual([]);
  });

  it('a place with no recordings reads as unavailable, naming the provider URL to record', async () => {
    const missing = replayProviders();
    const res = await getWeather(new Request('http://localhost/api/weather?lat=35.7&lon=139.7'));
    expect(res.status).toBe(502);
    expect(missing).toEqual([expect.stringMatching(/^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=35\.7&longitude=139\.7&/)]);
  });
});
