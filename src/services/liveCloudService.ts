import * as THREE from 'three';

const LIVE_CLOUDS_4K_URL = 'https://clouds.matteason.co.uk/images/4096x2048/clouds.jpg';
const LIVE_CLOUDS_2K_URL = 'https://clouds.matteason.co.uk/images/2048x1024/clouds.jpg';
const CLOUD_LOAD_TIMEOUT_MS = 10000;

export interface LiveCloudAsset {
  texture: THREE.Texture;
  resolutionLabel: string;
  sourceLabel: string;
  fetchedAtIso: string;
}

function loadCrossOriginImage(url: string, timeoutMs: number): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      img.src = '';
      reject(new Error(`Timed out loading live cloud map: ${url}`));
    }, timeoutMs);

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
      reject(new Error(`Failed to load live cloud map: ${url}`));
    };

    img.src = url;
  });
}

function buildCloudTexture(
  img: HTMLImageElement,
  maxTextureSize: number,
  maxAnisotropy: number,
): THREE.Texture {
  let source: HTMLImageElement | HTMLCanvasElement = img;

  if (img.naturalWidth > maxTextureSize || img.naturalHeight > maxTextureSize) {
    const scale = Math.min(maxTextureSize / img.naturalWidth, maxTextureSize / img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.floor(img.naturalWidth * scale));
    canvas.height = Math.max(2, Math.floor(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context to downscale live cloud texture');
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    source = canvas;
  }

  const tex = new THREE.Texture(source);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Fetches the latest near-real-time global weather satellite cloud composite (EUMETSAT, updated every 3 hours).
 * Uses 4K on hardware GPUs and 2K on software/low-cap renderers, returning null cleanly if offline.
 */
export async function fetchLiveSatelliteClouds(
  renderer: THREE.WebGLRenderer,
  options?: { maxUploadSize?: number; anisotropyCap?: number },
): Promise<LiveCloudAsset | null> {
  const gpuMax = renderer.capabilities.maxTextureSize || 4096;
  const maxTextureSize = options?.maxUploadSize ? Math.min(gpuMax, options.maxUploadSize) : gpuMax;
  const gpuAniso = renderer.capabilities.getMaxAnisotropy() || 4;
  const maxAnisotropy = Math.min(gpuAniso, options?.anisotropyCap ?? 8);

  const useHighRes = maxTextureSize >= 4096;
  const url = useHighRes ? LIVE_CLOUDS_4K_URL : LIVE_CLOUDS_2K_URL;
  const resolutionLabel = useHighRes ? '4K' : '2K';

  try {
    const img = await loadCrossOriginImage(url, CLOUD_LOAD_TIMEOUT_MS);
    const texture = buildCloudTexture(img, maxTextureSize, maxAnisotropy);
    return {
      texture,
      resolutionLabel,
      sourceLabel: `EUMETSAT ${resolutionLabel} (3h)`,
      fetchedAtIso: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
