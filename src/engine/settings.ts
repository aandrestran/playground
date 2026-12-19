import type { LayerSettings } from '@/types/terra';

/** The layers a new page shows. A share link lists only the layers that differ from these. */
export const DEFAULT_LAYERS: Readonly<LayerSettings> = {
  atmosphere: true,
  clouds: true,
  liveClouds: true,
  cloudShadows: true,
  cityLights: true,
  auroras: true,
  liveAurora: true,
  terrainRelief: true,
  displacementScale: 0.018,
  countryBorders: false,
  graticule: false,
  landmarks: true,
  earthquakes: true,
  naturalEvents: true,
  wildfires: false,
  satellites: true,
  moon: true,
  trueMoonScale: false,
  eclipticTilt: true,
};

export type BooleanLayer = { [K in keyof LayerSettings]: LayerSettings[K] extends boolean ? K : never }[keyof LayerSettings];

export const BOOLEAN_LAYERS = (Object.keys(DEFAULT_LAYERS) as (keyof LayerSettings)[]).filter(
  (key): key is BooleanLayer => typeof DEFAULT_LAYERS[key] === 'boolean',
);

/** The limits the engine holds its settings to. A share link outside them is reported, not clamped. */
export const SETTING_LIMITS = {
  /** Date.UTC reads years 0 to 99 as 1900 to 1999, so the clock has always started in 1901. */
  earliestTimeMs: Date.UTC(1901, 0, 1),
  latestTimeMs: Date.UTC(4000, 11, 31),
  /** Simulated seconds per real second, either way. */
  maxTimeScale: 100_000,
  maxDisplacementScale: 0.06,
} as const;
