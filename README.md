# TERRA — Hyper-Realistic 3D Interactive Earth

A real-time WebGL2 3D interactive Earth explorer and orbital satellite tracker built with **Three.js**, custom **GLSL shaders**, **astronomy-engine**, **satellite.js**, **React 19**, and **Vite**.

## Highlights

- **Physically-Based Planetary Rendering**: 8K NASA-derived Blue Marble daytime albedo, 4K topographic normal relief, 4K GEBCO 3D terrain elevation displacement, and Cook-Torrance GGX animated ocean sun-glint reflections.
- **Rayleigh & Mie Atmospheric Scattering**: Ray-marched optical depth scattering shell with sapphire sunlit horizon glow, fiery amber sunset terminator reddening, and forward-scattered Mie solar glare.
- **Live Weather Satellite Cloud Deck & Real-Time Surface Shadows**: Near-real-time global EUMETSAT cloud imagery (updated every 3 hours) with thermal-IR polar calibration, analytic ray-sphere cloud shadows cast onto Earth, and instant toggle/fallback to the bundled 8K NASA mosaic.
- **Night-Side City Lights & Live NOAA Space-Weather Auroras**: 8K NASA Black Marble urban illumination with selective HDR bloom (attenuated by overhead cloud cover) and live NOAA SWPC OVATION volumetric polar auroras + real-time Planetary Kp geomagnetic telemetry (with procedural dipole fallback).
- **Astronomical Accuracy**: Live UTC subsolar illumination, 23.44° axial obliquity, seasonal day-of-year scrubber, NASA LRO/LOLA Moon with Lommel-Seeliger regolith shading, and 4K Milky Way + spectral B-V starfield.
- **Live Planetary Events 3D Layer**: Real-time USGS M2.5+ 24h earthquakes (magnitude-scaled seismic pulse rings) and NASA EONET v3 active volcanoes, severe storms, sea/lake ice, and opt-in wildfires, backed by edge-cached Vercel Functions.
- **Geospatial Explorer, Live Weather & 3D Measurement**: Instant search across 67 global cities, peaks, and spaceports; click-anywhere geodetic lat/lon, elevation, solar horizon, and live Open-Meteo surface weather (`°C / °F`); interactive 3D great-circle distance & flight/ISS transit arc (`Shift + Click`); shareable `#lat=&lon=&alt=` viewpoint links; and clean HUD-free PNG snapshots.
- **Live SGP4 Satellites**: Real-time propagation for ISS, Tiangong, Hubble, Terra, Aqua, NOAA-20, Sentinel-2A, and GOES-16 with live NORAD TLE sync and collision-safe spacecraft chase-cam.

## Development

```bash
npm install
npm run dev
```

## Testing & Production Build

```bash
npm run test
npm run build
npm run preview
```

## Planetary Texture Pipeline

Textures live locally in `public/textures/*.webp`. To regenerate them from upstream NASA / Solar System Scope sources:

```bash
npm run fetch-textures
```

See [CREDITS.md](./CREDITS.md) for open-license scientific imagery and orbital data attributions.
