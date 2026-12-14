import * as THREE from 'three';
import type { LoadProgress } from '@/types/terra';

export interface PlanetaryTextures {
  day: THREE.Texture;
  night: THREE.Texture;
  clouds: THREE.Texture;
  normal: THREE.Texture;
  specular: THREE.Texture;
  elevation: THREE.Texture;
  stars: THREE.Texture;
  moonAlbedo: THREE.Texture;
  moonNormal: THREE.Texture;
  sampleElevationMeters: (latDeg: number, lonDeg: number) => {
    elevationM: number;
    isOcean: boolean;
  };
  sampleShapedLandHeight: (latDeg: number, lonDeg: number) => number;
}

interface TextureSpec {
  key: keyof Omit<PlanetaryTextures, 'sampleElevationMeters' | 'sampleShapedLandHeight'>;
  url: string;
  label: string;
  srgb: boolean;
  wrapX: boolean;
}

const TEXTURE_SPECS: TextureSpec[] = [
  { key: 'day', url: '/textures/earth_day_8k.webp', label: '8K Earth Blue Marble Albedo', srgb: true, wrapX: true },
  { key: 'night', url: '/textures/earth_night_8k.webp', label: '8K Earth Black Marble City Lights', srgb: true, wrapX: true },
  { key: 'clouds', url: '/textures/earth_clouds_8k.webp', label: '8K Global Cloud Deck', srgb: false, wrapX: true },
  { key: 'normal', url: '/textures/earth_normal_4k.webp', label: '4K Topographic Normal Map', srgb: false, wrapX: true },
  { key: 'specular', url: '/textures/earth_specular_4k.webp', label: '4K Ocean Specular Mask', srgb: false, wrapX: true },
  { key: 'elevation', url: '/textures/earth_elevation_4k.webp', label: '4K GEBCO Elevation DEM', srgb: false, wrapX: true },
  { key: 'stars', url: '/textures/stars_milky_way_4k.webp', label: '4K Milky Way Starfield', srgb: true, wrapX: true },
  { key: 'moonAlbedo', url: '/textures/moon_albedo_2k.webp', label: '2K NASA LRO Lunar Albedo', srgb: true, wrapX: true },
  { key: 'moonNormal', url: '/textures/moon_normal_2k.webp', label: 'NASA LOLA Lunar Relief', srgb: false, wrapX: true },
];

export const SEA_LEVEL_NORM = 143 / 255;

/**
 * Matches earth.vert.glsl radial elevation shaping verbatim so CPU picking and landmark anchoring
 * align tightly with GPU-displaced terrain vertices.
 */
export function computeShapedLandHeight(rawElevNorm: number, seaLevelNorm = SEA_LEVEL_NORM): number {
  const landHeight = THREE.MathUtils.clamp(
    (rawElevNorm - seaLevelNorm) / (1 - seaLevelNorm),
    0,
    1,
  );
  return landHeight > 0 ? THREE.MathUtils.lerp(landHeight, Math.sqrt(landHeight), 0.28) : 0;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load texture: ${url}`));
    img.src = url;
  });
}

function buildTextureFromImage(
  img: HTMLImageElement,
  spec: TextureSpec,
  maxTextureSize: number,
  maxAnisotropy: number,
): THREE.Texture {
  let source: HTMLImageElement | HTMLCanvasElement = img;

  // Safeguard for devices whose WebGL max texture size is < 8192 (e.g., older mobile GPUs)
  if (img.naturalWidth > maxTextureSize || img.naturalHeight > maxTextureSize) {
    const scale = Math.min(maxTextureSize / img.naturalWidth, maxTextureSize / img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.floor(img.naturalWidth * scale));
    canvas.height = Math.max(2, Math.floor(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      source = canvas;
    }
  }

  const tex = new THREE.Texture(source);
  // Always upload as standard RGBA8 so WebGL2 gl.generateMipmap() is 100% color-renderable
  // across every GPU/ANGLE/SwiftShader backend; sRGB->linear decoding runs explicitly in GLSL.
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = spec.wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(maxAnisotropy, 16);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createSurfaceSamplers(
  elevImg: HTMLImageElement,
  specImg: HTMLImageElement,
): {
  sampleElevationMeters: (latDeg: number, lonDeg: number) => {
    elevationM: number;
    isOcean: boolean;
  };
  sampleShapedLandHeight: (latDeg: number, lonDeg: number) => number;
} {
  const w = 1024;
  const h = 512;

  const sampleCanvas = (img: HTMLImageElement): Uint8ClampedArray | null => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  };

  const elevData = sampleCanvas(elevImg);
  const specData = sampleCanvas(specImg);

  const sampleBilinearElevNorm = (latDeg: number, lonDeg: number): number => {
    if (!elevData) return SEA_LEVEL_NORM;
    const u = ((((lonDeg + 180) % 360) + 360) % 360) / 360;
    const v = THREE.MathUtils.clamp((90 - latDeg) / 180, 0, 1);
    const fx = u * w - 0.5;
    const fy = v * (h - 1);
    const x0 = ((Math.floor(fx) % w) + w) % w;
    const x1 = (x0 + 1) % w;
    const y0 = Math.min(h - 1, Math.max(0, Math.floor(fy)));
    const y1 = Math.min(h - 1, y0 + 1);
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);

    const r00 = elevData[(y0 * w + x0) * 4] / 255;
    const r10 = elevData[(y0 * w + x1) * 4] / 255;
    const r01 = elevData[(y1 * w + x0) * 4] / 255;
    const r11 = elevData[(y1 * w + x1) * 4] / 255;
    const top = r00 + (r10 - r00) * tx;
    const bot = r01 + (r11 - r01) * tx;
    return top + (bot - top) * ty;
  };

  const sampleElevationMeters = (latDeg: number, lonDeg: number) => {
    if (!elevData || !specData) {
      return { elevationM: 0, isOcean: false };
    }
    const u = ((((lonDeg + 180) % 360) + 360) % 360) / 360;
    const v = THREE.MathUtils.clamp((90 - latDeg) / 180, 0, 1);
    const px = Math.min(w - 1, Math.max(0, Math.round(u * (w - 1))));
    const py = Math.min(h - 1, Math.max(0, Math.round(v * (h - 1))));
    const idx = (py * w + px) * 4;

    const elevNorm = elevData[idx] / 255;
    const specNorm = specData[idx] / 255;
    const isOcean = specNorm > 0.5;

    let elevationM: number;
    if (elevNorm >= SEA_LEVEL_NORM) {
      elevationM = ((elevNorm - SEA_LEVEL_NORM) / (1 - SEA_LEVEL_NORM)) * 8849;
    } else {
      elevationM = ((elevNorm - SEA_LEVEL_NORM) / SEA_LEVEL_NORM) * 10984;
    }

    if (!isOcean && elevationM < 0) elevationM = 0;
    return { elevationM: Math.round(elevationM), isOcean };
  };

  const sampleShapedLandHeight = (latDeg: number, lonDeg: number): number => {
    const elevNorm = sampleBilinearElevNorm(latDeg, lonDeg);
    return computeShapedLandHeight(elevNorm);
  };

  return { sampleElevationMeters, sampleShapedLandHeight };
}

export async function loadPlanetaryTextures(
  renderer: THREE.WebGLRenderer,
  onProgress?: (progress: LoadProgress) => void,
  options?: { maxUploadSize?: number; anisotropyCap?: number },
): Promise<PlanetaryTextures> {
  const gpuMax = renderer.capabilities.maxTextureSize || 4096;
  const maxTextureSize = options?.maxUploadSize ? Math.min(gpuMax, options.maxUploadSize) : gpuMax;
  const gpuAniso = renderer.capabilities.getMaxAnisotropy() || 4;
  const maxAnisotropy = Math.min(gpuAniso, options?.anisotropyCap ?? 8);
  const total = TEXTURE_SPECS.length;
  let loaded = 0;

  onProgress?.({
    loaded: 0,
    total,
    percent: 4,
    currentAsset: TEXTURE_SPECS[0].label,
    ready: false,
  });

  const images = new Map<TextureSpec['key'], HTMLImageElement>();

  await Promise.all(
    TEXTURE_SPECS.map(async (spec) => {
      const img = await loadImage(spec.url);
      images.set(spec.key, img);
      loaded += 1;
      onProgress?.({
        loaded,
        total,
        percent: Math.round((loaded / total) * 100),
        currentAsset: spec.label,
        ready: loaded === total,
      });
    }),
  );

  const built = {} as Record<TextureSpec['key'], THREE.Texture>;
  for (const spec of TEXTURE_SPECS) {
    const img = images.get(spec.key)!;
    built[spec.key] = buildTextureFromImage(img, spec, maxTextureSize, maxAnisotropy);
  }

  const { sampleElevationMeters, sampleShapedLandHeight } = createSurfaceSamplers(
    images.get('elevation')!,
    images.get('specular')!,
  );

  return {
    ...built,
    sampleElevationMeters,
    sampleShapedLandHeight,
  };
}
