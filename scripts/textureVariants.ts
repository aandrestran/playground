import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { VISUAL_MAPS, textureUrl } from '../src/engine/textureQuality.ts';

export const CACHE_SCHEMA_VERSION = 1;
export const DEFAULT_WEBP_QUALITY = 86;
export const DEFAULT_WEBP_EFFORT = 4;
export const VARIANT_WIDTHS = [2048, 4096] as const;

/** Source-matched WebP qualities aligned with scripts/fetch-textures.py. */
export const VARIANT_QUALITY_BY_MAP: Readonly<Record<string, number>> = {
  '/textures/earth_day_8k.webp': 86,
  '/textures/earth_night_8k.webp': 86,
  '/textures/earth_clouds_8k.webp': 78,
};

export type SharpLoader = () => Promise<typeof import('sharp').default>;

export interface TextureVariantsOptions {
  /** Persistent disk cache directory. Defaults to `.vercel/cache/terra-texture-variants`. */
  cacheDir?: string;
  /** Directory containing public texture assets. Defaults to `public`. */
  publicDir?: string;
  /** Source visual map URLs to downscale. Defaults to `VISUAL_MAPS`. */
  maps?: readonly string[];
  /** Target output widths in pixels. Defaults to `[2048, 4096]`. */
  widths?: readonly number[];
  /** Per-map WebP quality overrides keyed by original map URL. */
  qualityByMap?: Readonly<Record<string, number>>;
  /** WebP encoder effort (0-6). Defaults to `4` (Sharp default). */
  effort?: number;
  /** Maps an original texture URL and target width to the emitted variant URL. */
  variantUrl?: (original: string, width: number) => string;
  /** Optional Sharp version override for cache keys (defaults to installed sharp version). */
  sharpVersion?: string;
  /** Optional cache schema version override for cache keys. */
  cacheSchemaVersion?: number;
  /** Optional Sharp loader override (primarily for unit tests). */
  loadSharp?: SharpLoader;
}

export interface VariantCacheKeyInput {
  sourceHash: string;
  width: number;
  quality: number;
  effort: number;
  sharpVersion: string;
  cacheSchemaVersion?: number;
}

interface VariantSpec {
  url: string;
  source: string;
  width: number;
  quality: number;
}

const require = createRequire(import.meta.url);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
let cachedSharpVersion: string | null = null;

/** Read installed Sharp version from its package.json without loading native libvips bindings. */
export function readInstalledSharpVersion(): string {
  if (cachedSharpVersion !== null) return cachedSharpVersion;
  try {
    let dir = dirname(require.resolve('sharp'));
    for (let depth = 0; depth < 4; depth++) {
      const pkgPath = join(dir, 'package.json');
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: string; version?: string };
        if (pkg.name === 'sharp' && typeof pkg.version === 'string') {
          cachedSharpVersion = pkg.version;
          return cachedSharpVersion;
        }
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // Fall back when Sharp cannot be resolved statically.
  }
  cachedSharpVersion = 'unknown';
  return cachedSharpVersion;
}

export function qualityForMap(
  originalUrl: string,
  qualityByMap: Readonly<Record<string, number>> = VARIANT_QUALITY_BY_MAP,
): number {
  const normalizedUrl = '/' + originalUrl.replace(/^\/+/, '');
  return qualityByMap[originalUrl] ?? qualityByMap[normalizedUrl] ?? DEFAULT_WEBP_QUALITY;
}

export function hashSourceBytes(sourceBytes: Buffer): string {
  return createHash('sha256').update(sourceBytes).digest('hex');
}

export function computeVariantCacheKey(input: VariantCacheKeyInput): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        cacheSchemaVersion: input.cacheSchemaVersion ?? CACHE_SCHEMA_VERSION,
        sharpVersion: input.sharpVersion,
        width: input.width,
        quality: input.quality,
        effort: input.effort,
        sourceHash: input.sourceHash,
      }),
    )
    .digest('hex');
}

function cacheFilePrefix(url: string): string {
  return url
    .replace(/^\/+/, '')
    .replace(/\.webp$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '__');
}

function cacheFileName(url: string, key: string): string {
  return `${cacheFilePrefix(url)}-${key}.webp`;
}

const WEBP_FIRST_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X']);

/** Pure-JS structural RIFF/WebP container and chunk-boundary validator (zero Sharp import on warm cache hits). */
export function isValidWebpBuffer(buffer: Buffer): boolean {
  if (buffer.length < 20) return false;
  if (buffer.subarray(0, 4).toString('ascii') !== 'RIFF') return false;
  if (buffer.subarray(8, 12).toString('ascii') !== 'WEBP') return false;

  const riffSize = buffer.readUInt32LE(4);
  if (riffSize < 12 || riffSize + 8 !== buffer.length) return false;

  const firstFourCC = buffer.subarray(12, 16).toString('ascii');
  if (!WEBP_FIRST_CHUNKS.has(firstFourCC)) return false;

  let offset = 12;
  let hasImageChunk = false;
  while (offset < buffer.length) {
    if (offset + 8 > buffer.length) return false;
    const fourCC = buffer.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buffer.readUInt32LE(offset + 4);
    if (chunkSize === 0 && offset === 12) return false;
    if ((fourCC === 'VP8 ' || fourCC === 'VP8L') && chunkSize > 0) {
      hasImageChunk = true;
    }
    const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
    if (nextOffset > buffer.length) return false;
    offset = nextOffset;
  }

  return offset === buffer.length && hasImageChunk;
}

async function readCachedVariant(cachePath: string): Promise<Buffer | null> {
  try {
    const buffer = await readFile(cachePath);
    return isValidWebpBuffer(buffer) ? buffer : null;
  } catch {
    return null;
  }
}

async function writeCachedVariant(cacheDir: string, url: string, key: string, buffer: Buffer): Promise<void> {
  if (!isValidWebpBuffer(buffer)) return;
  const prefix = cacheFilePrefix(url);
  const finalName = `${prefix}-${key}.webp`;
  const finalPath = join(cacheDir, finalName);
  const tmpPath = join(cacheDir, `.${prefix}-${key}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);

  try {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(tmpPath, buffer);
    await rename(tmpPath, finalPath);
  } catch {
    await unlink(tmpPath).catch(() => undefined);
    return;
  }

  // Safely prune older cache keys for the same variant prefix without touching temp files or other variants.
  try {
    const entries = await readdir(cacheDir);
    const stalePrefix = `${prefix}-`;
    for (const entry of entries) {
      if (entry === finalName || !entry.startsWith(stalePrefix) || !entry.endsWith('.webp')) continue;
      const hashPart = entry.slice(stalePrefix.length, -'.webp'.length);
      if (SHA256_HEX_RE.test(hashPart)) {
        await unlink(join(cacheDir, entry)).catch(() => undefined);
      }
    }
  } catch {
    // Non-fatal: the freshly written cache entry is already in place.
  }
}

/**
 * Decode a source map at most once and encode all missing target widths serially.
 * Preserves 1-channel grayscale vs 3-channel RGB / 4-channel RGBA without bloating raw buffers.
 */
async function encodeMissingVariants(
  sourceBytes: Buffer,
  missing: readonly VariantSpec[],
  effort: number,
  sharp: typeof import('sharp').default,
): Promise<Map<string, Buffer>> {
  const encoded = new Map<string, Buffer>();
  if (missing.length === 0) return encoded;

  if (missing.length === 1) {
    const target = missing[0];
    const input = sharp(sourceBytes);
    const meta = await input.metadata();
    if (meta.channels === 1) input.toColorspace('b-w');
    const buffer = await input
      .resize({ width: target.width })
      .webp({ quality: target.quality, effort })
      .toBuffer();
    encoded.set(target.url, buffer);
    return encoded;
  }

  // Decode once at the largest requested width (leverages libwebp shrink-on-load to keep peak RSS low),
  // then encode each target width serially from the single decoded pixel buffer.
  const sorted = [...missing].sort((a, b) => b.width - a.width);
  const maxWidth = sorted[0].width;
  const input = sharp(sourceBytes);
  const meta = await input.metadata();
  if (meta.channels === 1) input.toColorspace('b-w');
  const { data, info } = await input
    .resize({ width: maxWidth })
    .raw()
    .toBuffer({ resolveWithObject: true });

  for (const target of sorted) {
    const pipeline = sharp(data, {
      raw: {
        width: info.width,
        height: info.height,
        channels: info.channels,
      },
    });
    if (info.channels === 1) pipeline.toColorspace('b-w');
    if (target.width !== info.width) pipeline.resize({ width: target.width });
    const buffer = await pipeline.webp({ quality: target.quality, effort }).toBuffer();
    encoded.set(target.url, buffer);
  }

  return encoded;
}

/** Resize from the originals at build time so a phone never has to decode the 8K set. */
export function textureVariants(options: TextureVariantsOptions = {}): Plugin {
  const cacheDir = options.cacheDir ?? resolve('.vercel', 'cache', 'terra-texture-variants');
  const publicDir = options.publicDir ?? resolve('public');
  const maps = options.maps ?? VISUAL_MAPS;
  const widths = options.widths ?? VARIANT_WIDTHS;
  const qualityByMap = options.qualityByMap ?? VARIANT_QUALITY_BY_MAP;
  const effort = options.effort ?? DEFAULT_WEBP_EFFORT;
  const resolveVariantUrl = options.variantUrl ?? ((orig: string, width: number) => textureUrl('/' + orig.replace(/^\/+/, ''), width));
  const sharpVersion = options.sharpVersion ?? readInstalledSharpVersion();
  const cacheSchemaVersion = options.cacheSchemaVersion ?? CACHE_SCHEMA_VERSION;
  const loadSharp: SharpLoader = options.loadSharp ?? (() => import('sharp').then((mod) => mod.default));

  const variantsByUrl = new Map<string, VariantSpec>();
  const variantsBySource = new Map<string, VariantSpec[]>();

  for (const original of maps) {
    const source = resolve(publicDir, original.replace(/^\/+/, ''));
    const quality = qualityForMap(original, qualityByMap);
    const group: VariantSpec[] = [];
    for (const width of widths) {
      const url = '/' + resolveVariantUrl(original, width).replace(/^\/+/, '');
      const spec: VariantSpec = { url, source, width, quality };
      variantsByUrl.set(url, spec);
      group.push(spec);
    }
    variantsBySource.set(source, group);
  }

  let sharpPromise: Promise<typeof import('sharp').default> | null = null;
  function getSharp(): Promise<typeof import('sharp').default> {
    if (!sharpPromise) {
      const pending = loadSharp().catch((err) => {
        if (sharpPromise === pending) sharpPromise = null;
        throw err;
      });
      sharpPromise = pending;
    }
    return sharpPromise;
  }

  async function resolveGroup(source: string, group: readonly VariantSpec[]): Promise<Map<string, Buffer>> {
    const sourceBytes = await readFile(source);
    const sourceHash = hashSourceBytes(sourceBytes);
    const results = new Map<string, Buffer>();
    const missing: VariantSpec[] = [];
    const keysByUrl = new Map<string, string>();

    // Check persistent disk cache for every target width before touching Sharp.
    for (const variant of group) {
      const key = computeVariantCacheKey({
        sourceHash,
        width: variant.width,
        quality: variant.quality,
        effort,
        sharpVersion,
        cacheSchemaVersion,
      });
      keysByUrl.set(variant.url, key);
      const cached = await readCachedVariant(join(cacheDir, cacheFileName(variant.url, key)));
      if (cached !== null) {
        results.set(variant.url, cached);
      } else {
        missing.push(variant);
      }
    }

    if (missing.length === 0) return results;

    const sharp = await getSharp();
    const freshlyEncoded = await encodeMissingVariants(sourceBytes, missing, effort, sharp);
    for (const variant of missing) {
      const buffer = freshlyEncoded.get(variant.url);
      if (!buffer) continue;
      results.set(variant.url, buffer);
      const key = keysByUrl.get(variant.url);
      if (key) {
        await writeCachedVariant(cacheDir, variant.url, key, buffer);
      }
    }

    return results;
  }

  async function resolveSingleVariant(variant: VariantSpec): Promise<Buffer> {
    const results = await resolveGroup(variant.source, [variant]);
    const buffer = results.get(variant.url);
    if (!buffer) {
      throw new Error(`Failed to generate texture variant: ${variant.url}`);
    }
    return buffer;
  }

  return {
    name: 'terra-texture-variants',
    async generateBundle() {
      // Process each 8K source map serially to bound peak build memory.
      for (const [source, group] of variantsBySource) {
        const buffers = await resolveGroup(source, group);
        for (const variant of group) {
          const buffer = buffers.get(variant.url);
          if (buffer) {
            this.emitFile({ type: 'asset', fileName: variant.url.replace(/^\/+/, ''), source: buffer });
          }
        }
      }
    },
    configureServer(server) {
      const inMemory = new Map<string, Promise<Buffer>>();
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split('?')[0] ?? '';
        const variant = variantsByUrl.get(url);
        if (!variant) return next();
        let pending: Promise<Buffer> | undefined;
        try {
          pending = inMemory.get(url);
          if (!pending) {
            pending = resolveSingleVariant(variant);
            inMemory.set(url, pending);
          }
          const body = await pending;
          res.setHeader('Content-Type', 'image/webp');
          res.end(body);
        } catch (error) {
          if (pending && inMemory.get(url) === pending) {
            inMemory.delete(url);
          }
          next(error);
        }
      });
    },
  };
}
