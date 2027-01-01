import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { getLocationById } from '@/data/locations';
import { loadPlanetaryTextures } from '@/engine/TextureLoader';
import { textureOptions, textureUrl } from '@/engine/textureQuality';

describe('planetary map resolution', () => {
  it.each([
    [false, false, 8192, 8, '8k'],
    [false, true, 4096, 8, '4k'],
    [true, false, 2048, 1, '2k'],
    [true, true, 2048, 1, '2k'],
  ] as const)('selects the visual maps for software=%s and touch=%s', (software, touch, width, anisotropy, suffix) => {
    expect(textureOptions(software, touch)).toEqual({ maxUploadSize: width, anisotropyCap: anisotropy });
    for (const map of ['day', 'night', 'clouds']) {
      expect(textureUrl('/textures/earth_' + map + '_8k.webp', width))
        .toEqual('/textures/earth_' + map + '_' + suffix + '.webp');
    }
  });

  it('preserves the surface samples and leaves other assets alone', () => {
    for (const asset of ['earth_elevation_4k', 'earth_specular_4k', 'stars_milky_way_4k', 'other_8k']) {
      const url = '/textures/' + asset + '.webp';
      expect(textureUrl(url, 2048)).toBe(url);
    }
  });

  it('keeps the elevation readout when only the ocean mask fails to load', async () => {
    class FakeImage {
      naturalWidth = 2;
      naturalHeight = 1;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(url: string) {
        queueMicrotask(() => (url.includes('specular') ? this.onerror?.() : this.onload?.()));
      }
    }
    const context = {
      drawImage: () => undefined,
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(255),
      }),
    };
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => context }) });
    try {
      const renderer = { capabilities: { maxTextureSize: 8192, getMaxAnisotropy: () => 8 } };
      const textures = await loadPlanetaryTextures(renderer as unknown as Parameters<typeof loadPlanetaryTextures>[0]);
      expect(textures.sampleShapedLandHeight(28, 87)).toBe(1);
      expect(textures.sampleElevationMeters(28, 87)).toEqual({ elevationM: 6400, isOcean: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads the real elevation map close to known heights and depths', async () => {
    const pixels = new Map<string, Uint8ClampedArray>();
    for (const name of ['elevation', 'specular']) {
      const file = fileURLToPath(new URL(`../../../public/textures/earth_${name}_4k.webp`, import.meta.url));
      const { data } = await sharp(file).resize(2048, 1024).ensureAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
      pixels.set(name, new Uint8ClampedArray(data));
    }
    class FakeImage {
      naturalWidth = 4096;
      naturalHeight = 2048;
      map = '';
      onload: (() => void) | null = null;
      set src(url: string) {
        this.map = /elevation|specular/.exec(url)?.[0] ?? '';
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('document', {
      createElement: () => {
        let map = '';
        const context = {
          drawImage: (img: FakeImage) => {
            map = img.map;
          },
          getImageData: () => ({ data: pixels.get(map) }),
        };
        return { width: 0, height: 0, getContext: () => context };
      },
    });
    try {
      const renderer = { capabilities: { maxTextureSize: 8192, getMaxAnisotropy: () => 8 } };
      const { sampleElevationMeters } = await loadPlanetaryTextures(
        renderer as unknown as Parameters<typeof loadPlanetaryTextures>[0],
      );
      // Listed places on even ground, where a map that averages 20 km should agree with the height on the card.
      for (const id of ['south-pole', 'greenland', 'madrid', 'nairobi', 'sahara-eye']) {
        const place = getLocationById(id)!;
        const { elevationM, isOcean } = sampleElevationMeters(place.lat, place.lon);
        expect(Math.abs(elevationM - place.elevationM!), `${id} reads ${elevationM} m`).toBeLessThan(150);
        expect(isOcean, id).toBe(false);
      }
      // Sea floor from NOAA's ETOPO grid.
      for (const [lat, lon, depthM] of [[31, -161.5, -5566], [-14, 0.5, -5399], [31, -71.5, -5416], [-5, 78.5, -4943]]) {
        const { elevationM, isOcean } = sampleElevationMeters(lat, lon);
        expect(Math.abs(elevationM - depthM), `${lat}, ${lon} reads ${elevationM} m`).toBeLessThan(400);
        expect(isOcean, `${lat}, ${lon}`).toBe(true);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('packs DEM and ocean samplers into independent 1-channel buffers with exact bilinear parity', async () => {
    const elevPixels = [255, 143, 0, 200, 143, 200, 50, 100];
    const specPixels = [0, 0, 255, 0, 255, 0, 255, 255];

    const toRgba = (reds: number[]): Uint8ClampedArray => {
      const out = new Uint8ClampedArray(reds.length * 4);
      for (let i = 0; i < reds.length; i++) {
        out[i * 4] = reds[i];
        out[i * 4 + 1] = 17;
        out[i * 4 + 2] = 33;
        out[i * 4 + 3] = 255;
      }
      return out;
    };

    class FakeImage {
      naturalWidth = 4;
      naturalHeight = 2;
      kind: 'elevation' | 'specular' | 'other' = 'other';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(url: string) {
        this.kind = url.includes('elevation') ? 'elevation' : url.includes('specular') ? 'specular' : 'other';
        queueMicrotask(() => this.onload?.());
      }
    }

    const rgbaBuffers: Uint8ClampedArray[] = [];
    const createdCanvases: Array<{ width: number; height: number; getContext: () => unknown }> = [];

    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('document', {
      createElement: () => {
        let drawnKind: 'elevation' | 'specular' | 'other' = 'other';
        const ctx = {
          drawImage: (img: FakeImage) => {
            drawnKind = img.kind;
          },
          getImageData: () => {
            const data = toRgba(drawnKind === 'specular' ? specPixels : elevPixels);
            rgbaBuffers.push(data);
            return { data };
          },
        };
        const canvas = { width: 0, height: 0, getContext: () => ctx };
        createdCanvases.push(canvas);
        return canvas;
      },
    });

    try {
      const renderer = { capabilities: { maxTextureSize: 8192, getMaxAnisotropy: () => 8 } };
      const textures = await loadPlanetaryTextures(renderer as unknown as Parameters<typeof loadPlanetaryTextures>[0]);

      const checkReadouts = () => {
        // Exact texel centers for 4x2 grid: x={0..3} -> lon={-135, -45, 45, 135}, y={0,1} -> lat={45, -45}
        expect(textures.sampleElevationMeters(45, -135)).toEqual({ elevationM: 6400, isOcean: false });
        expect(textures.sampleShapedLandHeight(45, -135)).toBe(1);
        expect(textures.sampleElevationMeters(45, -45)).toEqual({ elevationM: 0, isOcean: false });
        expect(textures.sampleShapedLandHeight(45, -45)).toBe(0);
        expect(textures.sampleElevationMeters(45, 45)).toEqual({ elevationM: -8000, isOcean: true });
        expect(textures.sampleShapedLandHeight(45, 45)).toBe(0);

        // Bilinear midpoint across (255, 143, 143, 200) -> avg 185.25 -> 2414 m; longitude wraps +360°
        expect(textures.sampleElevationMeters(0, -90)).toEqual({ elevationM: 2414, isOcean: false });
        expect(textures.sampleElevationMeters(0, 270)).toEqual(textures.sampleElevationMeters(0, -90));
        expect(textures.sampleShapedLandHeight(0, 270)).toBeCloseTo(textures.sampleShapedLandHeight(0, -90), 10);
      };

      checkReadouts();

      // Zeroing temporary RGBA ImageData buffers must not affect packed 1-channel samplers
      expect(rgbaBuffers).toHaveLength(2);
      for (const buf of rgbaBuffers) buf.fill(0);
      checkReadouts();

      // Scratch sampler canvases must be released back to 0x0
      expect(createdCanvases).toHaveLength(2);
      for (const canvas of createdCanvases) {
        expect(canvas.width).toBe(0);
        expect(canvas.height).toBe(0);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
