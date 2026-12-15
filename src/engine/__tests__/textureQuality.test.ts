import { describe, expect, it } from 'vitest';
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
});
