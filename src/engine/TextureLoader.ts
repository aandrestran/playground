import * as THREE from 'three';
import { textureUrl } from './textureQuality';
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
  critical?: boolean;
  fallbackRgba: [number, number, number, number];
}

const IMAGE_LOAD_TIMEOUT_MS = 30_000;

const TEXTURE_SPECS: TextureSpec[] = [
  { key: 'day', url: '/textures/earth_day_8k.webp', label: 'Earth Blue Marble Albedo', srgb: true, wrapX: true, critical: true, fallbackRgba: [18, 45, 92, 255] },
  { key: 'night', url: '/textures/earth_night_8k.webp', label: 'Earth Black Marble City Lights', srgb: true, wrapX: true, fallbackRgba: [0, 0, 0, 255] },
  { key: 'clouds', url: '/textures/earth_clouds_8k.webp', label: 'Global Cloud Deck', srgb: false, wrapX: true, fallbackRgba: [0, 0, 0, 255] },
  { key: 'normal', url: '/textures/earth_normal_4k.webp', label: '4K Topographic Normal Map', srgb: false, wrapX: true, fallbackRgba: [128, 128, 255, 255] },
  { key: 'specular', url: '/textures/earth_specular_4k.webp', label: '4K Ocean Specular Mask', srgb: false, wrapX: true, fallbackRgba: [0, 0, 0, 255] },
  { key: 'elevation', url: '/textures/earth_elevation_4k.webp', label: '4K GEBCO Elevation DEM', srgb: false, wrapX: true, fallbackRgba: [143, 143, 143, 255] },
  { key: 'stars', url: '/textures/stars_milky_way_4k.webp', label: '4K Milky Way Starfield', srgb: true, wrapX: true, fallbackRgba: [2, 4, 8, 255] },
  { key: 'moonAlbedo', url: '/textures/moon_albedo_2k.webp', label: '2K NASA LRO Lunar Albedo', srgb: true, wrapX: true, fallbackRgba: [145, 145, 145, 255] },
  { key: 'moonNormal', url: '/textures/moon_normal_2k.webp', label: 'NASA LOLA Lunar Relief', srgb: false, wrapX: true, fallbackRgba: [128, 128, 255, 255] },
];

export const SEA_LEVEL_NORM = 143 / 255;
/**
 * The elevation map's scale: white is 6,400 m up and black 8,000 m down. NASA gives these on its pages for the two
 * images it was made from, Topography and Bathymetry (visibleearth.nasa.gov). Higher and deeper places read as the limit.
 */
const MAP_MAX_HEIGHT_M = 6400;
const MAP_MAX_DEPTH_M = 8000;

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
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      img.src = '';
      reject(new Error(`Timed out loading texture: ${url}`));
    }, IMAGE_LOAD_TIMEOUT_MS);

    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error(`Failed to load texture: ${url}`));
    };
    img.src = url;
  });
}

function buildFallbackTexture(spec: TextureSpec): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array(spec.fallbackRgba),
    1,
    1,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = spec.wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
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
  elevImg: HTMLImageElement | null,
  specImg: HTMLImageElement | null,
): {
  sampleElevationMeters: (latDeg: number, lonDeg: number) => {
    elevationM: number;
    isOcean: boolean;
  };
  sampleShapedLandHeight: (latDeg: number, lonDeg: number) => number;
} {
  // Use up to 2048x1024 matching uploaded DEM aspect for high ridge parity with GPU displacement
  const w = elevImg ? Math.min(2048, elevImg.naturalWidth || 1024) : 1024;
  const h = elevImg ? Math.min(1024, elevImg.naturalHeight || 512) : 512;

  const sampleRedChannel = (img: HTMLImageElement | null): Uint8Array | null => {
    if (!img) return null;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      c.width = 0;
      c.height = 0;
      return null;
    }
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const pixelCount = w * h;
    const red = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      red[i] = rgba[i * 4];
    }
    c.width = 0;
    c.height = 0;
    return red;
  };

  const elevData = sampleRedChannel(elevImg);
  const specData = sampleRedChannel(specImg);

  // Matches WebGL linear filtering with RepeatWrapping on S and ClampToEdge on T (texel centers on both axes)
  const sampleBilinearElevNorm = (latDeg: number, lonDeg: number): number => {
    if (!elevData) return SEA_LEVEL_NORM;
    const u = ((((lonDeg + 180) % 360) + 360) % 360) / 360;
    const v = THREE.MathUtils.clamp((90 - latDeg) / 180, 0, 1);
    const fx = u * w - 0.5;
    const fy = THREE.MathUtils.clamp(v * h - 0.5, 0, h - 1);
    const x0 = ((Math.floor(fx) % w) + w) % w;
    const x1 = (x0 + 1) % w;
    const y0 = Math.min(h - 1, Math.max(0, Math.floor(fy)));
    const y1 = Math.min(h - 1, y0 + 1);
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);

    const r00 = elevData[y0 * w + x0] / 255;
    const r10 = elevData[y0 * w + x1] / 255;
    const r01 = elevData[y1 * w + x0] / 255;
    const r11 = elevData[y1 * w + x1] / 255;
    const top = r00 + (r10 - r00) * tx;
    const bot = r01 + (r11 - r01) * tx;
    return top + (bot - top) * ty;
  };

  const sampleElevationMeters = (latDeg: number, lonDeg: number) => {
    if (!elevData) {
      return { elevationM: 0, isOcean: false };
    }
    const u = ((((lonDeg + 180) % 360) + 360) % 360) / 360;
    const v = THREE.MathUtils.clamp((90 - latDeg) / 180, 0, 1);
    const px = Math.floor(u * w) % w;
    const py = Math.min(h - 1, Math.max(0, Math.floor(v * h)));
    const idx = py * w + px;

    const elevNorm = sampleBilinearElevNorm(latDeg, lonDeg);
    // A missing ocean mask reads as land, like its black fallback texture; the DEM readout stays valid.
    const specNorm = specData ? specData[idx] / 255 : 0;
    const isOcean = specNorm > 0.5;

    let elevationM: number;
    if (elevNorm >= SEA_LEVEL_NORM) {
      elevationM = ((elevNorm - SEA_LEVEL_NORM) / (1 - SEA_LEVEL_NORM)) * MAP_MAX_HEIGHT_M;
    } else {
      elevationM = ((elevNorm - SEA_LEVEL_NORM) / SEA_LEVEL_NORM) * MAP_MAX_DEPTH_M;
    }

    // Preserve signed land depressions (e.g., Death Valley, Dead Sea); clamp noise only if deeply ocean-coded on land
    return { elevationM: Math.round(elevationM) || 0, isOcean };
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

  const images = new Map<TextureSpec['key'], HTMLImageElement | null>();

  await Promise.all(
    TEXTURE_SPECS.map(async (spec) => {
      try {
        const url = textureUrl(spec.url, maxTextureSize);
        // Keep the original fallback for a variant missing during a deployment.
        const img = url === spec.url
          ? await loadImage(url)
          : await loadImage(url).catch(() => loadImage(spec.url));
        images.set(spec.key, img);
      } catch (err) {
        if (spec.critical) throw err;
        images.set(spec.key, null);
      }
      loaded += 1;
      onProgress?.({
        loaded,
        total,
        percent: Math.min(96, Math.round((loaded / total) * 96)),
        currentAsset: spec.label,
        ready: false,
      });
    }),
  );

  const built = {} as Record<TextureSpec['key'], THREE.Texture>;
  for (const spec of TEXTURE_SPECS) {
    const img = images.get(spec.key);
    built[spec.key] = img
      ? buildTextureFromImage(img, spec, maxTextureSize, maxAnisotropy)
      : buildFallbackTexture(spec);
  }

  const { sampleElevationMeters, sampleShapedLandHeight } = createSurfaceSamplers(
    images.get('elevation') ?? null,
    images.get('specular') ?? null,
  );

  onProgress?.({
    loaded: total,
    total,
    percent: 100,
    currentAsset: 'Ready',
    ready: true,
  });

  return {
    ...built,
    sampleElevationMeters,
    sampleShapedLandHeight,
  };
}
