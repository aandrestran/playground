/**
 * Recorded provider answers, so the routes in api/ can run without the network.
 *
 * One JSON file per URL under tests/fixtures/providers/<host>/. Replay looks a request up by the file's
 * `url` field, character for character; the file name only helps people find it. scripts/localApi.ts
 * decides per request whether a route's providers are live, replayed or recorded.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WIKIDATA_FACT_PROPERTIES } from '../api/_lib/placeCore.ts';

export type ProviderMode = 'live' | 'replay' | 'record';

export const PROVIDER_MODES: readonly ProviderMode[] = ['live', 'replay', 'record'];

/** Relative to the project root. */
export const RECORDINGS_DIR = 'tests/fixtures/providers';

export interface Recording {
  /** The exact URL the route fetched. */
  url: string;
  recordedAt: string;
  status: number;
  contentType: string;
  /** The answer when it was JSON; `text` holds any other answer. */
  body?: unknown;
  text?: string;
  /** What was left out of a large answer (see trimmed). */
  note?: string;
}

export type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function requestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function isRecording(value: unknown): value is Recording {
  const r = value as Partial<Recording> | null;
  return typeof r?.url === 'string' && typeof r.status === 'number' && typeof r.contentType === 'string';
}

/** Every recording in `dir`, keyed by URL. A file that is not a recording is an error, not a silent miss. */
export function readRecordings(dir: string): Map<string, Recording> {
  const recordings = new Map<string, Recording>();
  let names: string[];
  try {
    names = readdirSync(dir, { recursive: true, encoding: 'utf8' });
  } catch {
    return recordings;
  }
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    const file = path.join(dir, name);
    const text = readFileSync(file, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
    }
    if (!isRecording(parsed)) throw new Error(`${file} is not a provider recording: it needs url, status and contentType`);
    recordings.set(parsed.url, parsed);
  }
  return recordings;
}

/** Where the recording of `url` lives: <host>/<path and query, shortened>-<hash>.json. */
export function recordingFile(dir: string, url: string): string {
  const { hostname, pathname, search } = new URL(url);
  const slug = `${pathname}${search}`.replace(/[^A-Za-z0-9.=-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80);
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 10);
  return path.join(dir, hostname, `${slug}-${hash}.json`);
}

type WikidataEntities = { entities: Record<string, { claims?: Record<string, unknown> } | null> };

/**
 * Wikidata sends every claim of an entity (about 1 MB for Paris), and the facts parser reads eight properties.
 * A recording keeps only WIKIDATA_FACT_PROPERTIES, the list the parser reads through, so it stays reviewable.
 */
function trimmed(url: string, body: unknown): { body: unknown; note?: string } {
  const { hostname, searchParams } = new URL(url);
  const entities = (body as Partial<WikidataEntities> | null)?.entities;
  if (hostname !== 'www.wikidata.org' || searchParams.get('action') !== 'wbgetentities' || !entities) return { body };
  const keep = new Set<string>(Object.values(WIKIDATA_FACT_PROPERTIES));
  const copy = structuredClone(body) as WikidataEntities;
  for (const entity of Object.values(copy.entities)) {
    if (entity?.claims) entity.claims = Object.fromEntries(Object.entries(entity.claims).filter(([p]) => keep.has(p)));
  }
  return { body: copy, note: 'claims other than WIKIDATA_FACT_PROPERTIES (api/_lib/placeCore.ts) left out' };
}

function toResponse(recording: Recording): Response {
  const empty = [204, 205, 304].includes(recording.status);
  const body = recording.body === undefined ? (recording.text ?? '') : JSON.stringify(recording.body);
  return new Response(empty ? null : body, {
    status: recording.status,
    headers: { 'content-type': recording.contentType },
  });
}

/** Answers from `recordings`. A URL with none fails the way an unreachable host does, after `onMissing`. */
export function replayFetch(
  recordings: Map<string, Recording>,
  onMissing: (url: string) => void,
  onReplayed: (url: string) => void = () => {},
): FetchFn {
  return async (input) => {
    const url = requestUrl(input);
    const recording = recordings.get(url);
    if (!recording) {
      onMissing(url);
      throw new TypeError(`fetch failed: no recording for ${url}`);
    }
    onReplayed(url);
    return toResponse(recording);
  };
}

/**
 * Fetches live and saves each answer a route can use (2xx, and 404 for providers where that means "no such
 * page") into `dir`. Other answers, such as a 429 or a 503, are passed on but not saved.
 */
export function recordingFetch(
  liveFetch: FetchFn,
  dir: string,
  report: (message: string) => void,
  onSaved: (url: string) => void = () => {},
): FetchFn {
  return async (input, init) => {
    const url = requestUrl(input);
    let live: Response;
    let text: string;
    try {
      live = await liveFetch(input, init);
      text = await live.text();
    } catch (error) {
      report(`not recorded: ${url} failed (${(error as Error)?.message ?? error})`);
      throw error;
    }
    const contentType = live.headers.get('content-type') ?? 'application/octet-stream';
    if (live.ok || live.status === 404) {
      let body: unknown;
      try {
        body = contentType.includes('json') ? JSON.parse(text) : undefined;
      } catch {
        body = undefined;
      }
      const kept = body === undefined ? undefined : trimmed(url, body);
      const recording: Recording = {
        url,
        recordedAt: new Date().toISOString(),
        status: live.status,
        contentType,
        ...(kept === undefined ? { text } : kept),
      };
      const file = recordingFile(dir, url);
      mkdirSync(path.dirname(file), { recursive: true });
      // Write the whole file under a name replay skips, then move it into place: a replay never reads half of it.
      const partial = `${file}.${process.pid}.partial`;
      writeFileSync(partial, `${JSON.stringify(recording, null, 2)}\n`);
      renameSync(partial, file);
      onSaved(url);
      report(`recorded ${live.status} ${url} -> ${file}`);
    } else {
      report(`not recorded: ${live.status} from ${url}; run the steps again to record it`);
    }
    return toResponse({ url, recordedAt: '', status: live.status, contentType, text });
  };
}
