/** Only visual maps get resized. Elevation and ocean-mask pixels also drive CPU picking. */
export const VISUAL_MAPS = [
  '/textures/earth_day_8k.webp',
  '/textures/earth_night_8k.webp',
  '/textures/earth_clouds_8k.webp',
];

export function textureOptions(software: boolean, coarsePointer: boolean) {
  if (software) return { maxUploadSize: 2048, anisotropyCap: 1 };
  return { maxUploadSize: coarsePointer ? 4096 : 8192, anisotropyCap: 8 };
}

export function textureUrl(original: string, maxWidth: number): string {
  if (maxWidth >= 8192 || !VISUAL_MAPS.includes(original)) return original;
  return original.replace('_8k.', maxWidth >= 4096 ? '_4k.' : '_2k.');
}
