import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Plugin, ViteDevServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CACHE_SCHEMA_VERSION,
  DEFAULT_WEBP_EFFORT,
  DEFAULT_WEBP_QUALITY,
  VARIANT_QUALITY_BY_MAP,
  VARIANT_WIDTHS,
  computeVariantCacheKey,
  hashSourceBytes,
  qualityForMap,
  readInstalledSharpVersion,
  textureVariants,
  type TextureVariantsOptions,
} from '../textureVariants.ts';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await chmod(dir, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

async function makeRgbWebp(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      raw[idx] = (x * 7 + seed * 31) & 255;
      raw[idx + 1] = (y * 11 + seed * 17) & 255;
      raw[idx + 2] = ((x ^ y) * 5 + seed * 13) & 255;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .webp({ quality: 90, effort: 4 })
    .toBuffer();
}

async function makeGrayscalePng(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      raw[y * width + x] = (x * 9 + y * 5 + seed * 29) & 255;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 1 } })
    .toColorspace('b-w')
    .png()
    .toBuffer();
}

async function makeRgbaPng(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      raw[idx] = (x * 5 + seed * 19) & 255;
      raw[idx + 1] = (y * 7 + seed * 23) & 255;
      raw[idx + 2] = ((x + y) * 3 + seed) & 255;
      raw[idx + 3] = (x + y) % 2 === 0 ? 128 : 255;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

interface EmittedAsset {
  fileName: string;
  source: Buffer;
}

async function runGenerateBundle(plugin: Plugin): Promise<Map<string, Buffer>> {
  const emitted = new Map<string, Buffer>();
  const hook = plugin.generateBundle;
  const fn = typeof hook === 'function' ? hook : hook?.handler;
  if (!fn) throw new Error('Plugin missing generateBundle hook');

  const ctx = {
    emitFile(asset: EmittedAsset) {
      emitted.set(asset.fileName, asset.source);
    },
  };
  await fn.call(ctx as never, {} as never, {} as never, false);
  return emitted;
}

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => unknown;

function attachMiddleware(plugin: Plugin): Middleware {
  const middlewares: Middleware[] = [];
  const hook = plugin.configureServer;
  const fn = typeof hook === 'function' ? hook : hook?.handler;
  if (!fn) throw new Error('Plugin missing configureServer hook');

  const server = {
    middlewares: {
      use(handler: Middleware) {
        middlewares.push(handler);
      },
    },
  } as unknown as ViteDevServer;
  (fn as (srv: ViteDevServer) => void)(server);
  expect(middlewares).toHaveLength(1);
  return middlewares[0];
}

async function invokeMiddleware(
  middleware: Middleware,
  url: string,
): Promise<{ nextCalled: boolean; nextError: unknown; headers: Record<string, string>; body: Buffer | null }> {
  const headers: Record<string, string> = {};
  let body: Buffer | null = null;
  let nextCalled = false;
  let nextError: unknown = undefined;

  const req = { url } as IncomingMessage;
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk?: Buffer | string) {
      body = Buffer.isBuffer(chunk) ? chunk : chunk !== undefined ? Buffer.from(chunk) : Buffer.alloc(0);
    },
  } as unknown as ServerResponse;

  await middleware(req, res, (err?: unknown) => {
    nextCalled = true;
    nextError = err;
  });

  return { nextCalled, nextError, headers, body };
}

function createTrackingSharp() {
  const sourceDecodeCalls: number[] = [];
  const rawEncodeCalls: Array<{ width: number; height: number; channels: number }> = [];
  let inFlightSourceDecodes = 0;
  let maxConcurrentSourceDecodes = 0;

  const trackedSharp = ((input?: Parameters<typeof sharp>[0], options?: Parameters<typeof sharp>[1]) => {
    const instance = sharp(input, options);
    if (options?.raw) {
      rawEncodeCalls.push({
        width: options.raw.width,
        height: options.raw.height,
        channels: options.raw.channels,
      });
    } else if (Buffer.isBuffer(input)) {
      sourceDecodeCalls.push(input.length);
      const originalToBuffer = instance.toBuffer.bind(instance);
      instance.toBuffer = ((...args: Parameters<typeof instance.toBuffer>) => {
        inFlightSourceDecodes++;
        maxConcurrentSourceDecodes = Math.max(maxConcurrentSourceDecodes, inFlightSourceDecodes);
        return (originalToBuffer(...args) as Promise<unknown>).finally(() => {
          inFlightSourceDecodes--;
        });
      }) as typeof instance.toBuffer;
    }
    return instance;
  }) as typeof sharp;

  const loadSharp = vi.fn(async () => trackedSharp);

  return {
    loadSharp,
    sourceDecodeCalls,
    rawEncodeCalls,
    getMaxConcurrentSourceDecodes: () => maxConcurrentSourceDecodes,
  };
}

describe('textureVariants configuration & cache key helpers', () => {
  it('matches source texture WebP qualities from fetch-textures.py and keeps effort 4', () => {
    expect(VARIANT_QUALITY_BY_MAP).toEqual({
      '/textures/earth_day_8k.webp': 86,
      '/textures/earth_night_8k.webp': 86,
      '/textures/earth_clouds_8k.webp': 78,
    });
    expect(qualityForMap('/textures/earth_clouds_8k.webp')).toBe(78);
    expect(qualityForMap('/textures/earth_day_8k.webp')).toBe(86);
    expect(qualityForMap('/textures/earth_night_8k.webp')).toBe(86);
    expect(qualityForMap('/textures/unknown_8k.webp')).toBe(DEFAULT_WEBP_QUALITY);
    expect(DEFAULT_WEBP_EFFORT).toBe(4);
    expect(VARIANT_WIDTHS).toEqual([2048, 4096]);
    expect(readInstalledSharpVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('produces distinct SHA-256 cache keys whenever any key input changes', () => {
    const base = {
      sourceHash: hashSourceBytes(Buffer.from('source-a')),
      width: 4096,
      quality: 86,
      effort: 4,
      sharpVersion: '0.35.6',
      cacheSchemaVersion: CACHE_SCHEMA_VERSION,
    };
    const baseKey = computeVariantCacheKey(base);
    expect(baseKey).toMatch(/^[0-9a-f]{64}$/);
    expect(computeVariantCacheKey({ ...base })).toBe(baseKey);
    expect(computeVariantCacheKey({ ...base, sourceHash: hashSourceBytes(Buffer.from('source-b')) })).not.toBe(baseKey);
    expect(computeVariantCacheKey({ ...base, width: 2048 })).not.toBe(baseKey);
    expect(computeVariantCacheKey({ ...base, quality: 78 })).not.toBe(baseKey);
    expect(computeVariantCacheKey({ ...base, effort: 5 })).not.toBe(baseKey);
    expect(computeVariantCacheKey({ ...base, sharpVersion: '0.36.0' })).not.toBe(baseKey);
    expect(computeVariantCacheKey({ ...base, cacheSchemaVersion: CACHE_SCHEMA_VERSION + 1 })).not.toBe(baseKey);
  });
});

async function makeSmoothWebp(width: number, height: number, fill: [number, number, number]): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: fill[0], g: fill[1], b: fill[2] } },
  })
    .webp({ quality: 86, effort: 4 })
    .toBuffer();
}

describe('textureVariants build cache, single-decode, and dev middleware', () => {
  it('populates disk cache on cold build with 1 source decode per map and hits cache with 0 Sharp calls on warm build', async () => {
    const root = await makeTempDir('terra-tv-cold-warm-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });

    const maps = ['/textures/earth_day_8k.webp', '/textures/earth_clouds_8k.webp'] as const;
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), await makeSmoothWebp(128, 64, [24, 68, 128]));
    await writeFile(join(publicDir, 'textures/earth_clouds_8k.webp'), await makeSmoothWebp(128, 64, [220, 220, 220]));

    const coldSpy = createTrackingSharp();
    const baseOptions: TextureVariantsOptions = {
      publicDir,
      cacheDir,
      maps,
      widths: [2048, 4096],
    };

    const coldAssets = await runGenerateBundle(textureVariants({ ...baseOptions, loadSharp: coldSpy.loadSharp }));

    // 2 source maps x 2 widths = 4 emitted assets at exact 2K/4K equirectangular dimensions.
    expect([...coldAssets.keys()].sort()).toEqual([
      'textures/earth_clouds_2k.webp',
      'textures/earth_clouds_4k.webp',
      'textures/earth_day_2k.webp',
      'textures/earth_day_4k.webp',
    ]);
    for (const [fileName, buf] of coldAssets) {
      const meta = await sharp(buf).metadata();
      expect(meta.format).toBe('webp');
      const expectedWidth = fileName.includes('_4k.') ? 4096 : 2048;
      expect(meta.width).toBe(expectedWidth);
      expect(meta.height).toBe(expectedWidth / 2);
    }

    // Single source decode per source map (2 decodes for 4 outputs) and strictly serial across maps.
    expect(coldSpy.loadSharp).toHaveBeenCalledTimes(1);
    expect(coldSpy.sourceDecodeCalls).toHaveLength(maps.length);
    expect(coldSpy.getMaxConcurrentSourceDecodes()).toBe(1);

    // Cache directory has 4 finalized .webp entries and zero leftover .tmp files.
    const cacheFiles = await readdir(cacheDir);
    expect(cacheFiles.filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(cacheFiles.filter((f) => f.endsWith('.webp'))).toHaveLength(4);

    // Warm run must not even load Sharp and must return byte-identical buffers.
    const warmLoadSharp = vi.fn(async () => {
      throw new Error('Sharp should never be loaded on a warm cache hit');
    });
    const warmAssets = await runGenerateBundle(textureVariants({ ...baseOptions, loadSharp: warmLoadSharp }));

    expect(warmLoadSharp).not.toHaveBeenCalled();
    expect([...warmAssets.keys()].sort()).toEqual([...coldAssets.keys()].sort());
    for (const [fileName, coldBuf] of coldAssets) {
      const warmBuf = warmAssets.get(fileName);
      expect(warmBuf).toBeDefined();
      expect(warmBuf!.equals(coldBuf)).toBe(true);
    }
  });

  it('applies per-map WebP quality so clouds (78) encodes smaller than day (86) on identical textured input', async () => {
    const root = await makeTempDir('terra-tv-quality-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });

    const identicalSource = await makeRgbWebp(256, 128, 42);
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), identicalSource);
    await writeFile(join(publicDir, 'textures/earth_clouds_8k.webp'), identicalSource);

    const assets = await runGenerateBundle(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['/textures/earth_day_8k.webp', '/textures/earth_clouds_8k.webp'],
        widths: [128],
        variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
      }),
    );

    const dayBytes = assets.get('textures/earth_day_128w.webp')!.length;
    const cloudsBytes = assets.get('textures/earth_clouds_128w.webp')!.length;
    expect(cloudsBytes).toBeLessThan(dayBytes);
  });

  it('invalidates cache and prunes stale entries when source bytes, width, quality, effort, sharpVersion, or schema change', async () => {
    const root = await makeTempDir('terra-tv-invalidate-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });

    const mapUrl = '/textures/earth_day_8k.webp';
    const mapPath = join(publicDir, 'textures/earth_day_8k.webp');
    await writeFile(mapPath, await makeRgbWebp(128, 64, 10));

    const variantUrl = (orig: string, w: number) => orig.replace('_8k.', `_${w}w.`);
    const run = async (overrides: Partial<TextureVariantsOptions> = {}) => {
      const spy = createTrackingSharp();
      const assets = await runGenerateBundle(
        textureVariants({
          publicDir,
          cacheDir,
          maps: [mapUrl],
          widths: [32, 64],
          variantUrl,
          loadSharp: spy.loadSharp,
          ...overrides,
        }),
      );
      return { assets, spy };
    };

    const initial = await run();
    expect(initial.spy.sourceDecodeCalls).toHaveLength(1);
    const initialCacheFiles = (await readdir(cacheDir)).sort();
    expect(initialCacheFiles).toHaveLength(2);

    // 1. Source bytes change -> cache miss + stale files pruned.
    await writeFile(mapPath, await makeRgbWebp(128, 64, 99));
    const afterSourceChange = await run();
    expect(afterSourceChange.spy.sourceDecodeCalls).toHaveLength(1);
    expect(afterSourceChange.assets.get('textures/earth_day_64w.webp')!.equals(initial.assets.get('textures/earth_day_64w.webp')!)).toBe(
      false,
    );
    const afterSourceFiles = (await readdir(cacheDir)).sort();
    expect(afterSourceFiles).toHaveLength(2);
    expect(afterSourceFiles).not.toEqual(initialCacheFiles);

    // 2. Quality change -> cache miss + stale files pruned.
    const afterQualityChange = await run({ qualityByMap: { [mapUrl]: 70 } });
    expect(afterQualityChange.spy.sourceDecodeCalls).toHaveLength(1);
    const afterQualityFiles = (await readdir(cacheDir)).sort();
    expect(afterQualityFiles).toHaveLength(2);
    expect(afterQualityFiles).not.toEqual(afterSourceFiles);

    // 3. Effort change -> cache miss + stale files pruned.
    const afterEffortChange = await run({ qualityByMap: { [mapUrl]: 70 }, effort: 2 });
    expect(afterEffortChange.spy.sourceDecodeCalls).toHaveLength(1);
    expect(await readdir(cacheDir)).toHaveLength(2);

    // 4. Target width change -> cache miss for new width.
    const afterWidthChange = await run({ qualityByMap: { [mapUrl]: 70 }, effort: 2, widths: [48] });
    expect(afterWidthChange.spy.sourceDecodeCalls).toHaveLength(1);
    const meta48 = await sharp(afterWidthChange.assets.get('textures/earth_day_48w.webp')!).metadata();
    expect(meta48.width).toBe(48);
    expect(meta48.height).toBe(24);

    // 5. Sharp version change -> cache miss.
    const afterSharpVer = await run({ qualityByMap: { [mapUrl]: 70 }, effort: 2, widths: [48], sharpVersion: '9.9.9' });
    expect(afterSharpVer.spy.sourceDecodeCalls).toHaveLength(1);

    // 6. Cache schema version change -> cache miss.
    const afterSchemaVer = await run({
      qualityByMap: { [mapUrl]: 70 },
      effort: 2,
      widths: [48],
      sharpVersion: '9.9.9',
      cacheSchemaVersion: CACHE_SCHEMA_VERSION + 1,
    });
    expect(afterSchemaVer.spy.sourceDecodeCalls).toHaveLength(1);

    // 7. Corrupt cached WebP file -> treated as miss and atomically healed.
    const currentEntries = (await readdir(cacheDir)).filter((f) => f.startsWith('textures__earth_day_48w-'));
    expect(currentEntries).toHaveLength(1);
    await writeFile(join(cacheDir, currentEntries[0]), Buffer.from('corrupt'));
    const afterHeal = await run({
      qualityByMap: { [mapUrl]: 70 },
      effort: 2,
      widths: [48],
      sharpVersion: '9.9.9',
      cacheSchemaVersion: CACHE_SCHEMA_VERSION + 1,
    });
    expect(afterHeal.spy.sourceDecodeCalls).toHaveLength(1);
    const healedMeta = await sharp(afterHeal.assets.get('textures/earth_day_48w.webp')!).metadata();
    expect(healedMeta.format).toBe('webp');
    expect(healedMeta.width).toBe(48);
  });

  it('preserves 1-channel grayscale, 3-channel RGB, and 4-channel RGBA without bloating grayscale raw decode', async () => {
    const root = await makeTempDir('terra-tv-channels-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });

    await writeFile(join(publicDir, 'textures/gray_8k.png'), await makeGrayscalePng(64, 32, 3));
    await writeFile(join(publicDir, 'textures/rgb_8k.webp'), await makeRgbWebp(64, 32, 4));
    await writeFile(join(publicDir, 'textures/rgba_8k.png'), await makeRgbaPng(64, 32, 5));

    const spy = createTrackingSharp();
    const assets = await runGenerateBundle(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['/textures/gray_8k.png', '/textures/rgb_8k.webp', '/textures/rgba_8k.png'],
        widths: [16, 32],
        variantUrl: (orig, w) => orig.replace(/_8k\.\w+$/, `_${w}w.webp`),
        loadSharp: spy.loadSharp,
      }),
    );

    // Raw intermediate buffers keep exact source channel counts: 1 (grayscale), 3 (RGB), 4 (RGBA).
    const rawChannels = spy.rawEncodeCalls.map((call) => call.channels);
    expect(rawChannels).toEqual([1, 1, 3, 3, 4, 4]);

    const grayMeta = await sharp(assets.get('textures/gray_32w.webp')!).metadata();
    expect(grayMeta.width).toBe(32);
    expect(grayMeta.height).toBe(16);
    expect(grayMeta.hasAlpha).toBe(false);

    const rgbMeta = await sharp(assets.get('textures/rgb_32w.webp')!).metadata();
    expect(rgbMeta.width).toBe(32);
    expect(rgbMeta.height).toBe(16);
    expect(rgbMeta.channels).toBe(3);
    expect(rgbMeta.hasAlpha).toBe(false);

    const rgbaMeta = await sharp(assets.get('textures/rgba_32w.webp')!).metadata();
    expect(rgbaMeta.width).toBe(32);
    expect(rgbaMeta.height).toBe(16);
    expect(rgbaMeta.channels).toBe(4);
    expect(rgbaMeta.hasAlpha).toBe(true);
  });

  it('falls back gracefully to in-memory encoding when cache directory is unwritable without failing or logging errors', async () => {
    const root = await makeTempDir('terra-tv-readonly-');
    const publicDir = join(root, 'public');
    await mkdir(join(publicDir, 'textures'), { recursive: true });
    await writeFile(join(publicDir, 'textures/earth_clouds_8k.webp'), await makeRgbWebp(64, 32, 7));

    // A regular file as the parent of cacheDir causes mkdir/write to fail reliably even when running as root.
    const blockerFile = join(root, 'not-a-directory');
    await writeFile(blockerFile, 'readonly-blocker');
    const impossibleCacheDir = join(blockerFile, 'terra-texture-variants');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const assets = await runGenerateBundle(
      textureVariants({
        publicDir,
        cacheDir: impossibleCacheDir,
        maps: ['/textures/earth_clouds_8k.webp'],
        widths: [16, 32],
        variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
      }),
    );

    expect(assets.size).toBe(2);
    const meta32 = await sharp(assets.get('textures/earth_clouds_32w.webp')!).metadata();
    const meta16 = await sharp(assets.get('textures/earth_clouds_16w.webp')!).metadata();
    expect(meta32.width).toBe(32);
    expect(meta16.width).toBe(16);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    // Also test an existing read-only directory (chmod 0555) when running as a non-root user.
    if (process.getuid && process.getuid() !== 0) {
      const readOnlyDir = join(root, 'ro-cache');
      await mkdir(readOnlyDir, { recursive: true });
      await chmod(readOnlyDir, 0o555);
      try {
        const roAssets = await runGenerateBundle(
          textureVariants({
            publicDir,
            cacheDir: readOnlyDir,
            maps: ['/textures/earth_clouds_8k.webp'],
            widths: [32],
            variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
          }),
        );
        expect(roAssets.size).toBe(1);
        expect(warnSpy).not.toHaveBeenCalled();
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        await chmod(readOnlyDir, 0o700).catch(() => undefined);
      }
    }
  });

  it('reuses the shared disk cache across configureServer() dev middleware and generateBundle()', async () => {
    const root = await makeTempDir('terra-tv-dev-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });
    await writeFile(join(publicDir, 'textures/earth_night_8k.webp'), await makeRgbWebp(64, 32, 11));

    const sharedOpts: TextureVariantsOptions = {
      publicDir,
      cacheDir,
      maps: ['/textures/earth_night_8k.webp'],
      widths: [16, 32],
      variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
    };

    // 1. Cold dev middleware encodes 32w on demand, serves image/webp, and populates disk cache.
    const devColdSpy = createTrackingSharp();
    const devColdMiddleware = attachMiddleware(textureVariants({ ...sharedOpts, loadSharp: devColdSpy.loadSharp }));

    // Non-variant path passes through cleanly.
    const passthrough = await invokeMiddleware(devColdMiddleware, '/textures/earth_elevation_4k.webp');
    expect(passthrough.nextCalled).toBe(true);
    expect(passthrough.nextError).toBeUndefined();

    // Concurrent requests for the same variant share one in-flight encode.
    const [resA, resB] = await Promise.all([
      invokeMiddleware(devColdMiddleware, '/textures/earth_night_32w.webp?t=1'),
      invokeMiddleware(devColdMiddleware, '/textures/earth_night_32w.webp?t=2'),
    ]);
    expect(resA.nextCalled).toBe(false);
    expect(resA.headers['content-type']).toBe('image/webp');
    expect(resA.body).not.toBeNull();
    expect(resB.body!.equals(resA.body!)).toBe(true);
    expect(devColdSpy.sourceDecodeCalls).toHaveLength(1);

    const meta32 = await sharp(resA.body!).metadata();
    expect(meta32.width).toBe(32);
    expect(meta32.height).toBe(16);

    // 2. Build hits disk cache for 32w and only encodes the missing 16w variant.
    const partialBuildSpy = createTrackingSharp();
    const built = await runGenerateBundle(textureVariants({ ...sharedOpts, loadSharp: partialBuildSpy.loadSharp }));
    expect(partialBuildSpy.sourceDecodeCalls).toHaveLength(1);
    expect(partialBuildSpy.rawEncodeCalls).toHaveLength(0); // Only 1 missing width -> direct single-width encode
    expect(built.get('textures/earth_night_32w.webp')!.equals(resA.body!)).toBe(true);

    // 3. A brand-new dev server hits disk cache for both variants with 0 Sharp calls.
    const devWarmLoadSharp = vi.fn(async () => {
      throw new Error('Sharp should not be loaded when disk cache already holds the variant');
    });
    const devWarmMiddleware = attachMiddleware(textureVariants({ ...sharedOpts, loadSharp: devWarmLoadSharp }));
    const resWarm = await invokeMiddleware(devWarmMiddleware, '/textures/earth_night_16w.webp');
    expect(devWarmLoadSharp).not.toHaveBeenCalled();
    expect(resWarm.headers['content-type']).toBe('image/webp');
    expect(resWarm.body!.equals(built.get('textures/earth_night_16w.webp')!)).toBe(true);
  });

  it('evicts failed in-memory promises in configureServer() so subsequent requests recover', async () => {
    const root = await makeTempDir('terra-tv-dev-err-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });

    const middleware = attachMiddleware(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['/textures/earth_day_8k.webp'],
        widths: [32],
        variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
      }),
    );

    // First request fails because source file does not exist yet.
    const failed = await invokeMiddleware(middleware, '/textures/earth_day_32w.webp');
    expect(failed.nextCalled).toBe(true);
    expect(failed.nextError).toBeInstanceOf(Error);

    // Once the source file exists, the next request succeeds cleanly.
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), await makeRgbWebp(64, 32, 19));
    const recovered = await invokeMiddleware(middleware, '/textures/earth_day_32w.webp');
    expect(recovered.nextCalled).toBe(false);
    expect(recovered.headers['content-type']).toBe('image/webp');
    const meta = await sharp(recovered.body!).metadata();
    expect(meta.width).toBe(32);
    expect(meta.height).toBe(16);
  });
});
