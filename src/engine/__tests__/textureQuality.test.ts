import { describe, expect, it, vi } from 'vitest';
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
      expect(textures.sampleElevationMeters(28, 87)).toEqual({ elevationM: 8849, isOcean: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
