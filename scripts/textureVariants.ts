import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { VISUAL_MAPS, textureUrl } from '../src/engine/textureQuality.ts';

/** Resize from the originals at build time so a phone never has to decode the 8K set. */
export function textureVariants(): Plugin {
  const variants = new Map<string, { source: string; width: number }>();
  for (const original of VISUAL_MAPS) {
    const source = resolve('public', original.slice(1));
    for (const width of [2048, 4096]) variants.set(textureUrl(original, width), { source, width });
  }

  async function encode({ source, width }: { source: string; width: number }) {
    const { default: sharp } = await import('sharp');
    return sharp(source).resize({ width }).webp({ quality: 92 }).toBuffer();
  }

  return {
    name: 'terra-texture-variants',
    async generateBundle() {
      // Encode serially to bound build memory when processing large maps.
      for (const [url, variant] of variants) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: await encode(variant) });
      }
    },
    configureServer(server) {
      const cache = new Map<string, Promise<Buffer>>();
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split('?')[0] ?? '';
        const variant = variants.get(url);
        if (!variant) return next();
        try {
          const result = cache.get(url) ?? encode(variant);
          cache.set(url, result);
          const body = await result;
          res.setHeader('Content-Type', 'image/webp');
          res.end(body);
        } catch (error) {
          cache.delete(url);
          next(error);
        }
      });
    },
  };
}
