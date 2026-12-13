# TERRA — Hyper-Realistic 3D Interactive Earth

A real-time WebGL2 3D interactive Earth explorer and orbital satellite tracker built with **Three.js**, custom **GLSL shaders**, **astronomy-engine**, **satellite.js**, **React 19**, and **Vite**.

## Highlights

- **Physically-Based Planetary Rendering**: 8K NASA-derived Blue Marble daytime albedo, 4K topographic normal relief, 4K GEBCO 3D terrain elevation displacement, and Cook-Torrance GGX animated ocean sun-glint reflections.
- **Rayleigh & Mie Atmospheric Scattering**: Ray-marched optical depth scattering shell with sapphire sunlit horizon glow, fiery amber sunset terminator reddening, and forward-scattered Mie solar glare.
- **Animated Cloud Deck & Real-Time Surface Shadows**: 8K drifting clouds with directional self-shadowing and analytic ray-sphere shadow projection cast onto continents and oceans below.
- **Night-Side City Lights & Polar Auroras**: 8K NASA Black Marble urban illumination with selective HDR bloom (attenuated by overhead cloud cover) and animated emerald-to-crimson geomagnetic auroral curtains around Earth's dipole poles.
- **Astronomical Accuracy**: Live UTC subsolar illumination, 23.44° axial obliquity, seasonal day-of-year scrubber, NASA LRO/LOLA Moon with Lommel-Seeliger regolith shading, and 4K Milky Way + spectral B-V starfield.
- **Geospatial Explorer & Live SGP4 Satellites**: Instant search across 67 global cities, peaks, and spaceports; click-anywhere geodetic lat/lon, elevation, and local solar horizon inspector; real-time SGP4 propagation for ISS, Tiangong, Hubble, Terra, Aqua, NOAA-20, Sentinel-2A, and GOES-16 with live TLE sync and spacecraft chase-cam.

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
