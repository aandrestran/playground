import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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
  isValidWebpBuffer,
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
  onNext?: (err?: unknown) => void,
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
    onNext?.(err);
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

  it('rejects all RIFF-prefixed corrupt/truncated cache entries, heals disk cache, and accepts VP8X RGBA and odd-chunk VP8L', async () => {
    const root = await makeTempDir('terra-tv-riff-heal-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });

    const mapUrl = '/textures/earth_day_8k.webp';
    const sourceBuf = await makeRgbWebp(128, 64, 55);
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), sourceBuf);

    const baseOpts: TextureVariantsOptions = {
      publicDir,
      cacheDir,
      maps: [mapUrl],
      widths: [64],
      variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
    };

    const initialAssets = await runGenerateBundle(textureVariants(baseOpts));
    const referenceBuf = initialAssets.get('textures/earth_day_64w.webp')!;
    expect(isValidWebpBuffer(referenceBuf)).toBe(true);

    const entries = await readdir(cacheDir);
    expect(entries).toHaveLength(1);
    const cachePath = join(cacheDir, entries[0]);

    // Case (i): 12-byte RIFF/WEBP header-only buffers.
    const header12ByteDeclaredLarge = Buffer.alloc(12);
    header12ByteDeclaredLarge.write('RIFF', 0, 'ascii');
    header12ByteDeclaredLarge.writeUInt32LE(5000, 4);
    header12ByteDeclaredLarge.write('WEBP', 8, 'ascii');

    const header12ByteMatchingSize = Buffer.alloc(12);
    header12ByteMatchingSize.write('RIFF', 0, 'ascii');
    header12ByteMatchingSize.writeUInt32LE(4, 4);
    header12ByteMatchingSize.write('WEBP', 8, 'ascii');
    expect(isValidWebpBuffer(header12ByteMatchingSize)).toBe(false);

    // Case (v): Forged matching RIFF size (16 + 8 === 24) with overflowing VP8 chunk size (99999).
    const forgedOverflowChunk = Buffer.alloc(24);
    forgedOverflowChunk.write('RIFF', 0, 'ascii');
    forgedOverflowChunk.writeUInt32LE(16, 4);
    forgedOverflowChunk.write('WEBP', 8, 'ascii');
    forgedOverflowChunk.write('VP8 ', 12, 'ascii');
    forgedOverflowChunk.writeUInt32LE(99999, 16);

    // Extra structural negatives: empty buffer, zero-size first chunk, and VP8X-only without image chunk.
    const zeroFirstChunk = Buffer.alloc(20);
    zeroFirstChunk.write('RIFF', 0, 'ascii');
    zeroFirstChunk.writeUInt32LE(12, 4);
    zeroFirstChunk.write('WEBP', 8, 'ascii');
    zeroFirstChunk.write('VP8 ', 12, 'ascii');
    zeroFirstChunk.writeUInt32LE(0, 16);

    const vp8xWithoutImageChunk = Buffer.alloc(30);
    vp8xWithoutImageChunk.write('RIFF', 0, 'ascii');
    vp8xWithoutImageChunk.writeUInt32LE(22, 4);
    vp8xWithoutImageChunk.write('WEBP', 8, 'ascii');
    vp8xWithoutImageChunk.write('VP8X', 12, 'ascii');
    vp8xWithoutImageChunk.writeUInt32LE(10, 16);

    expect(isValidWebpBuffer(Buffer.alloc(0))).toBe(false);
    expect(isValidWebpBuffer(zeroFirstChunk)).toBe(false);
    expect(isValidWebpBuffer(vp8xWithoutImageChunk)).toBe(false);

    const corruptCases: Array<{ name: string; payload: Buffer }> = [
      { name: '12-byte RIFF/WEBP header-only', payload: header12ByteDeclaredLarge },
      { name: '50% truncated real WebP', payload: referenceBuf.subarray(0, Math.floor(referenceBuf.length / 2)) },
      { name: '-1 B truncated real WebP', payload: referenceBuf.subarray(0, referenceBuf.length - 1) },
      { name: 'trailing-junk WebP', payload: Buffer.concat([referenceBuf, Buffer.from('trailing-junk-payload-123')]) },
      { name: 'forged matching-RIFF-size with overflowing VP8 chunk', payload: forgedOverflowChunk },
    ];

    for (const { name, payload } of corruptCases) {
      expect(isValidWebpBuffer(payload), `${name} must fail isValidWebpBuffer`).toBe(false);
      await writeFile(cachePath, payload);

      const spy = createTrackingSharp();
      const assets = await runGenerateBundle(textureVariants({ ...baseOpts, loadSharp: spy.loadSharp }));
      expect(spy.sourceDecodeCalls, `${name} must trigger Sharp re-encode`).toHaveLength(1);

      const emitted = assets.get('textures/earth_day_64w.webp')!;
      expect(emitted.equals(referenceBuf), `${name} must emit healed reference bytes`).toBe(true);
      const decoded = await sharp(emitted).raw().toBuffer({ resolveWithObject: true });
      expect(decoded.info.width).toBe(64);
      expect(decoded.info.height).toBe(32);

      const healedDisk = await readFile(cachePath);
      expect(isValidWebpBuffer(healedDisk), `${name} must heal disk cache`).toBe(true);
      expect(healedDisk.equals(referenceBuf), `${name} healed disk file must match reference`).toBe(true);

      const warmLoadSharp = vi.fn(async () => {
        throw new Error(`Sharp must not load on warm hit after healing ${name}`);
      });
      const warmAssets = await runGenerateBundle(textureVariants({ ...baseOpts, loadSharp: warmLoadSharp }));
      expect(warmLoadSharp).not.toHaveBeenCalled();
      expect(warmAssets.get('textures/earth_day_64w.webp')!.equals(referenceBuf)).toBe(true);
    }

    // Verify configureServer() also rejects a -1 B truncated cache entry and heals disk cache.
    await writeFile(cachePath, referenceBuf.subarray(0, referenceBuf.length - 1));
    const devSpy = createTrackingSharp();
    const middleware = attachMiddleware(textureVariants({ ...baseOpts, loadSharp: devSpy.loadSharp }));
    const devRes = await invokeMiddleware(middleware, '/textures/earth_day_64w.webp');
    expect(devSpy.sourceDecodeCalls).toHaveLength(1);
    expect(devRes.nextCalled).toBe(false);
    expect(devRes.headers['content-type']).toBe('image/webp');
    expect(devRes.body!.equals(referenceBuf)).toBe(true);
    expect((await readFile(cachePath)).equals(referenceBuf)).toBe(true);

    // Case (vi): Valid VP8X RGBA and lossless VP8L (with odd chunk size) pass isValidWebpBuffer with 0 false negatives.
    const vp8xRgba = await sharp(await makeRgbaPng(48, 24, 9))
      .webp({ quality: 80, effort: 4 })
      .toBuffer();
    expect(vp8xRgba.subarray(12, 16).toString('ascii')).toBe('VP8X');
    expect(isValidWebpBuffer(vp8xRgba)).toBe(true);

    let oddChunkVp8l: Buffer | null = null;
    for (let width = 17; width <= 64; width++) {
      const height = 13;
      const raw = Buffer.alloc(width * height * 3);
      for (let i = 0; i < raw.length; i++) {
        raw[i] = (i * 37 + width * 13) & 255;
      }
      const candidate = await sharp(raw, { raw: { width, height, channels: 3 } })
        .webp({ lossless: true, effort: 2 })
        .toBuffer();
      if (candidate.subarray(12, 16).toString('ascii') === 'VP8L' && (candidate.readUInt32LE(16) & 1) === 1) {
        oddChunkVp8l = candidate;
        break;
      }
    }
    expect(oddChunkVp8l, 'expected Sharp to produce a lossless VP8L buffer with odd chunk size').not.toBeNull();
    expect(isValidWebpBuffer(oddChunkVp8l!)).toBe(true);
    expect(isValidWebpBuffer(oddChunkVp8l!.subarray(0, oddChunkVp8l!.length - 1))).toBe(false);

    // Verify warm cache hits with VP8X RGBA and odd-chunk lossless VP8L buffers require 0 Sharp calls.
    for (const validSpecialBuf of [vp8xRgba, oddChunkVp8l!]) {
      await writeFile(cachePath, validSpecialBuf);
      const neverLoadSharp = vi.fn(async () => {
        throw new Error('Sharp should not load for valid cached VP8X/VP8L WebP');
      });
      const hitAssets = await runGenerateBundle(textureVariants({ ...baseOpts, loadSharp: neverLoadSharp }));
      expect(neverLoadSharp).not.toHaveBeenCalled();
      expect(hitAssets.get('textures/earth_day_64w.webp')!.equals(validSpecialBuf)).toBe(true);
    }
  });

  it('refuses to persist invalid or truncated WebP buffers in writeCachedVariant()', async () => {
    const root = await makeTempDir('terra-tv-write-guard-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), await makeRgbWebp(64, 32, 21));

    const truncated12B = Buffer.alloc(12);
    truncated12B.write('RIFF', 0, 'ascii');
    truncated12B.writeUInt32LE(5000, 4);
    truncated12B.write('WEBP', 8, 'ascii');

    const badSharp = ((input?: Parameters<typeof sharp>[0], options?: Parameters<typeof sharp>[1]) => {
      const instance = sharp(input, options);
      instance.toBuffer = (async () => truncated12B) as unknown as typeof instance.toBuffer;
      return instance;
    }) as typeof sharp;

    await runGenerateBundle(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['/textures/earth_day_8k.webp'],
        widths: [32],
        variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
        loadSharp: async () => badSharp,
      }),
    );

    const diskEntries = await readdir(cacheDir).catch(() => []);
    expect(diskEntries).toEqual([]);
  });

  it('does not evict a newer recovering in-flight promise during concurrent configureServer() error eviction', async () => {
    const root = await makeTempDir('terra-tv-dev-race-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), await makeRgbWebp(64, 32, 31));

    const createDeferred = <T>() => {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const firstEncodeStarted = createDeferred<void>();
    const firstEncodeGate = createDeferred<void>();
    const secondEncodeStarted = createDeferred<void>();
    const secondEncodeGate = createDeferred<void>();
    let encodeCalls = 0;

    const controlledSharp = ((input?: Parameters<typeof sharp>[0], options?: Parameters<typeof sharp>[1]) => {
      const instance = sharp(input, options);
      const originalToBuffer = instance.toBuffer.bind(instance);
      instance.toBuffer = (async (...args: Parameters<typeof instance.toBuffer>) => {
        const callIndex = ++encodeCalls;
        if (callIndex === 1) {
          firstEncodeStarted.resolve();
          await firstEncodeGate.promise;
        } else if (callIndex === 2) {
          secondEncodeStarted.resolve();
          await secondEncodeGate.promise;
        }
        return originalToBuffer(...args);
      }) as typeof instance.toBuffer;
      return instance;
    }) as typeof sharp;

    const middleware = attachMiddleware(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['/textures/earth_day_8k.webp'],
        widths: [32],
        variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
        loadSharp: async () => controlledSharp,
      }),
    );

    let req3Promise: ReturnType<typeof invokeMiddleware> | undefined;
    // Start req1 & req2 concurrently on the same failing promise p1.
    // Inside req1's next(err) callback — after req1 evicts p1 and BEFORE req2's catch runs — start req3 (creating p2).
    const req1Promise = invokeMiddleware(middleware, '/textures/earth_day_32w.webp?req=1', () => {
      req3Promise = invokeMiddleware(middleware, '/textures/earth_day_32w.webp?req=3');
    });
    const req2Promise = invokeMiddleware(middleware, '/textures/earth_day_32w.webp?req=2');

    await firstEncodeStarted.promise;
    expect(encodeCalls).toBe(1);

    firstEncodeGate.reject(new Error('transient encode error'));
    const [res1, res2] = await Promise.all([req1Promise, req2Promise]);
    expect(res1.nextCalled).toBe(true);
    expect(res1.nextError).toBeInstanceOf(Error);
    expect(res2.nextCalled).toBe(true);
    expect(res2.nextError).toBeInstanceOf(Error);
    expect(req3Promise).toBeDefined();

    // Wait for req3's recovering encode (p2) to start, then send req4 concurrently.
    // Because req2's catch checked inMemory.get(url) === pending, p2 is still cached and req4 must coalesce onto p2.
    await secondEncodeStarted.promise;
    const req4Promise = invokeMiddleware(middleware, '/textures/earth_day_32w.webp?req=4');

    secondEncodeGate.resolve();
    const [res3, res4] = await Promise.all([req3Promise!, req4Promise]);

    expect(res3.nextCalled).toBe(false);
    expect(res4.nextCalled).toBe(false);
    expect(res3.headers['content-type']).toBe('image/webp');
    expect(res4.headers['content-type']).toBe('image/webp');
    expect(res3.body!.equals(res4.body!)).toBe(true);
    expect(encodeCalls).toBe(2);

    const meta = await sharp(res3.body!).metadata();
    expect(meta.width).toBe(32);
    expect(meta.height).toBe(16);
  });

  it('recovers after a transient loadSharp() rejection in getSharp() and caches the resolved loader thereafter', async () => {
    const root = await makeTempDir('terra-tv-sharp-recover-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), await makeRgbWebp(64, 32, 37));

    // 1. Recovery in configureServer() + reuse of resolved sharpPromise on a subsequent uncached width.
    let devLoadAttempts = 0;
    const devLoadSharp = vi.fn(async () => {
      devLoadAttempts++;
      if (devLoadAttempts === 1) {
        throw new Error('transient sharp load failure');
      }
      return sharp;
    });

    const middleware = attachMiddleware(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['/textures/earth_day_8k.webp'],
        widths: [16, 32],
        variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
        loadSharp: devLoadSharp,
      }),
    );

    const first = await invokeMiddleware(middleware, '/textures/earth_day_32w.webp');
    expect(first.nextCalled).toBe(true);
    expect((first.nextError as Error)?.message).toBe('transient sharp load failure');
    expect(devLoadSharp).toHaveBeenCalledTimes(1);

    const second = await invokeMiddleware(middleware, '/textures/earth_day_32w.webp');
    expect(second.nextCalled).toBe(false);
    expect(second.headers['content-type']).toBe('image/webp');
    expect(devLoadSharp).toHaveBeenCalledTimes(2);
    expect((await sharp(second.body!).metadata()).width).toBe(32);

    const third = await invokeMiddleware(middleware, '/textures/earth_day_16w.webp');
    expect(third.nextCalled).toBe(false);
    expect(third.headers['content-type']).toBe('image/webp');
    expect(devLoadSharp).toHaveBeenCalledTimes(2);
    expect((await sharp(third.body!).metadata()).width).toBe(16);

    // 2. Recovery in generateBundle() on the same plugin instance.
    let buildLoadAttempts = 0;
    const buildLoadSharp = vi.fn(async () => {
      buildLoadAttempts++;
      if (buildLoadAttempts === 1) {
        throw new Error('transient build sharp failure');
      }
      return sharp;
    });
    const buildPlugin = textureVariants({
      publicDir,
      cacheDir: join(root, 'build-cache'),
      maps: ['/textures/earth_day_8k.webp'],
      widths: [32],
      variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
      loadSharp: buildLoadSharp,
    });

    await expect(runGenerateBundle(buildPlugin)).rejects.toThrow('transient build sharp failure');
    expect(buildLoadSharp).toHaveBeenCalledTimes(1);

    const recoveredAssets = await runGenerateBundle(buildPlugin);
    expect(buildLoadSharp).toHaveBeenCalledTimes(2);
    const meta = await sharp(recoveredAssets.get('textures/earth_day_32w.webp')!).metadata();
    expect(meta.width).toBe(32);
    expect(meta.height).toBe(16);
  });

  it('normalizes leading slashes for custom slash-less options.maps in configureServer() and qualityForMap()', async () => {
    const root = await makeTempDir('terra-tv-slashless-');
    const publicDir = join(root, 'public');
    const cacheDir = join(root, 'cache');
    await mkdir(join(publicDir, 'textures'), { recursive: true });
    await writeFile(join(publicDir, 'textures/earth_clouds_8k.webp'), await makeRgbWebp(64, 32, 43));
    await writeFile(join(publicDir, 'textures/earth_day_8k.webp'), await makeSmoothWebp(128, 64, [24, 68, 128]));

    expect(qualityForMap('textures/earth_clouds_8k.webp')).toBe(78);

    // Custom slash-less maps + slash-less variantUrl.
    const customMiddleware = attachMiddleware(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['textures/earth_clouds_8k.webp'],
        widths: [32],
        variantUrl: (orig, w) => orig.replace('_8k.', `_${w}w.`),
      }),
    );
    const customRes = await invokeMiddleware(customMiddleware, '/textures/earth_clouds_32w.webp');
    expect(customRes.nextCalled).toBe(false);
    expect(customRes.headers['content-type']).toBe('image/webp');
    const customMeta = await sharp(customRes.body!).metadata();
    expect(customMeta.width).toBe(32);
    expect(customMeta.height).toBe(16);

    // Custom slash-less maps + default variantUrl (textureUrl).
    const defaultUrlMiddleware = attachMiddleware(
      textureVariants({
        publicDir,
        cacheDir,
        maps: ['textures/earth_day_8k.webp'],
        widths: [2048],
      }),
    );
    const defaultRes = await invokeMiddleware(defaultUrlMiddleware, '/textures/earth_day_2k.webp');
    expect(defaultRes.nextCalled).toBe(false);
    expect(defaultRes.headers['content-type']).toBe('image/webp');
    const defaultMeta = await sharp(defaultRes.body!).metadata();
    expect(defaultMeta.width).toBe(2048);
    expect(defaultMeta.height).toBe(1024);
  });
});
