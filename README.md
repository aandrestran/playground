# TERRA — Hyper-Realistic 3D Interactive Earth

A real-time WebGL2 3D interactive Earth explorer and orbital satellite tracker built with **Three.js**, custom **GLSL shaders**, **astronomy-engine**, **satellite.js**, **React 19**, and **Vite**.

## Highlights

- **Physically-Based Planetary Rendering**: 8K NASA-derived Blue Marble daytime albedo, 4K topographic normal relief, 4K GEBCO 3D terrain elevation displacement, and Cook-Torrance GGX animated ocean sun-glint reflections.
- **Rayleigh & Mie Atmospheric Scattering**: Ray-marched optical depth scattering shell with sapphire sunlit horizon glow, fiery amber sunset terminator reddening, and forward-scattered Mie solar glare.
- **Live Weather Satellite Cloud Deck & Real-Time Surface Shadows**: Near-real-time global EUMETSAT cloud imagery (updated every 3 hours) with thermal-IR polar calibration, analytic ray-sphere cloud shadows cast onto Earth, and instant toggle/fallback to the bundled 8K NASA mosaic.
- **Night-Side City Lights & Live NOAA Space-Weather Auroras**: 8K NASA Black Marble urban illumination with selective HDR bloom (attenuated by overhead cloud cover) and live NOAA SWPC OVATION volumetric polar auroras + real-time Planetary Kp geomagnetic telemetry (with procedural dipole fallback).
- **Astronomical Accuracy**: Live UTC subsolar illumination, 23.44° axial obliquity, seasonal day-of-year scrubber, NASA LRO/LOLA Moon with Lommel-Seeliger regolith shading, and 4K Milky Way + spectral B-V starfield.
- **Live Planetary Events 3D Layer**: Real-time USGS M2.5+ 24h earthquakes (magnitude-scaled seismic pulse rings) and NASA EONET v3 active volcanoes, severe storms, sea/lake ice, and opt-in wildfires, backed by edge-cached Vercel Functions.
- **Place explorer** — Search the local catalog, global results, or coordinates. Select a place to see photos, nearby landmarks, local time, an Open-Meteo forecast, solar conditions, and terrain elevation.
- **Measurement and sharing** — Use `Shift + Click` or Tools to measure a great-circle route, copy a viewpoint link, or export a clean PNG. Links include `#lat=&lon=&alt=` and an optional Earth-fixed `target` for off-center views. They capture camera framing while simulation time and spacecraft continue to move.
- **Live SGP4 Satellites**: Real-time propagation for ISS, Tiangong, Hubble, Terra, Aqua, NOAA-20, Sentinel-2A, and GOES-16 with live NORAD TLE sync and collision-safe spacecraft chase-cam.

## Explore Earth

Open **Layers → Explore** and choose **Ring of Fire**, **From ice to rainforest**, or **Routes to space**. Each three-stop journey flies to a place and gives you something to look for. Use **Next stop** and **Back** at your own pace. Finishing leaves the final place open. Selecting another place ends the guide.

Use the bookmark in a place card to save a search result, journey stop or point on the globe. Return to **Layers → Explore** to revisit or remove it. Up to 100 places are kept in this browser, separately from recent searches. If browser storage is unavailable, changes last only in the current tab.

In **Layers**, turn on **Latitude & longitude** for a 15° grid with a brighter equator and prime meridian. **Country borders** loads approximate shared land boundaries from Natural Earth at 1:110 million scale. These simplified lines are intended for global orientation. Both layers start off.

## Development

```bash
npm ci
npm run dev
```

The Node.js version is set by `engines` in `package.json`. Vercel and CI both read it.

`npm run dev` and `npm run preview` also serve the functions in `api/` at `/api/<name>`, as Vercel does.

## Interface Components

Buttons, switches, sliders and segmented controls come from [Liquid Glass UI](https://liquidglass.onemorethink.dev/docs), on Tailwind CSS v4.

- `src/components/liquid-glass/` holds the kit's files exactly as published. Do not edit them. Change how a control looks in `src/ui/glassControls.tsx`, through props and classes.
- To add or update a component, run `npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/<name>.json`. The command drops each file's header comment, licence note included, so compare the result with the `content` in that JSON and restore it. Keep `@ui-sdk/*` pinned to an exact version while it is in beta.
- Use `material="tinted"` over the globe. Clear glass bends a picture of the page behind it, and that picture cannot follow a canvas that redraws every frame.

## Testing & Production Build

```bash
npm run check     # type check + unit and static tests, in seconds
npm run e2e       # production build + offline browser tests (minutes)
npm run drive -- --recipe satellites   # drive one feature; save screenshots, state and broken rules
npm run prove-fix # does a test this change adds or edits fail without the fix?
npm run build
npm run preview
```

The [browser test guide](./tests/e2e/README.md) covers the Playwright suite, `npm run drive` and the services they exercise. `features.json` maps each feature to its code, its tests and a `drive` recipe that reaches it.

GitHub Actions runs `npm run check`, the production build, and the offline Chromium tests on pull requests and pushes to `main`. To include real provider responses, choose **TERRA checks → Run workflow** and enable the live tests. Failed runs retain test reports and failure screenshots for seven days.

A pull request that is a fix (its title starts with `fix:` or `fix(scope):`, or it closes an issue labelled `bug`) must also pass **Prove fix**: `npm run prove-fix` runs the change's tests with the fix and on the code before it (unit test files whole), and fails unless one of them passes with the fix and fails without it. `npm run prove-fix -- --help` says what counts.

On a touch screen, drag to rotate and pinch to zoom. The Orbital and Earth–Moon presets fit the screen on rotation until you take control. Tap TERRA to reset the view.

## Planetary Texture Pipeline

Textures live in `public/textures/*.webp`. The build generates 2K and 4K variants of the 8K day, night, and cloud maps with Sharp. The dev server generates these on demand. Software renderers request 2K, devices with a coarse primary pointer request up to 4K, and desktop GPUs can request 8K. The renderer also respects the GPU texture limit. All tiers use the same source elevation and ocean mask for picking.

Regenerate the original maps from the NASA and Solar System Scope sources with the following command.

```bash
npm run fetch-textures
```

See [CREDITS.md](./CREDITS.md) for open-license scientific imagery and orbital data attributions.
