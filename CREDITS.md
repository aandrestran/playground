# Data & Texture Credits

TERRA uses authentic scientific imagery, elevation models, star catalogs, and orbital ephemerides released under public domain or open attribution licenses:

## Planetary Surface & Sky Imagery
- **Earth Day Map (8K), Night City Lights (8K), Clouds (8K), Terrain Normal Map, Ocean Specular Mask, Milky Way Starfield**  
  Source: [Solar System Scope Textures](https://www.solarsystemscope.com/textures/) (derived from NASA Visible Earth Blue Marble & Black Marble datasets)  
  License: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- **Earth Global Elevation & Bathymetry Map (GEBCO / NASA Visible Earth)**  
  Source: [Wikimedia Commons — World_elevation_map.png](https://commons.wikimedia.org/wiki/File:World_elevation_map.png) by Avsa, combining NASA Earth Observatory Topography & Bathymetry (Jesse Allen / GEBCO)  
  License: [Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/) / NASA Public Domain base imagery
- **Moon Albedo & LOLA Lunar Elevation (CGI Moon Kit #4720)**  
  Source: [NASA Scientific Visualization Studio — CGI Moon Kit](https://svs.gsfc.nasa.gov/4720/) (Lunar Reconnaissance Orbiter Camera & LOLA teams, Ernie Wright)  
  License: NASA Public Domain

## Astronomy, Live Weather, Planetary Events & Space Weather Feeds
- **Live Global Satellite Cloud Cover (3h composite)**: EUMETSAT global infrared cloud mosaic via [Live Earth Cloud Map (`clouds.matteason.co.uk`)](https://clouds.matteason.co.uk/)
- **Live Auroral Ovals & Geomagnetic Kp Index**: [NOAA Space Weather Prediction Center (SWPC)](https://www.swpc.noaa.gov/) — OVATION Prime Aurora Forecast (`ovation_aurora_latest.json`) & Planetary K-index (`noaa-planetary-k-index.json`, US Government Public Domain)
- **Live Earthquakes (M2.5+ Past 24h)**: [USGS Earthquake Hazards Program](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php) GeoJSON Summary Feed (US Government Public Domain)
- **Live Natural Events (Volcanoes, Severe Storms, Sea/Lake Ice, Wildfires)**: [NASA Earth Observatory Natural Event Tracker (EONET v3)](https://eonet.gsfc.nasa.gov/) (NASA Public Domain)
- **Live Surface Weather Telemetry**: [Open-Meteo Weather Forecast API](https://open-meteo.com/) (CC BY 4.0)
- **Solar & Lunar Positions, Sidereal Time**: [`astronomy-engine`](https://github.com/cosinekitty/astronomy) (MIT License)
- **Satellite Orbit Propagation (SGP4/SDP4)**: [`satellite.js`](https://github.com/shashwatak/satellite-js) (MIT License)
- **Live NORAD Two-Line Element (TLE) Sets**: CelesTrak / [TLE API (`tle.ivanstanojevic.me`)](https://tle.ivanstanojevic.me/)

## Place Search, Details, Photos & Country Data (zero API keys)
- **Global Place Search (Geocoding)**: [Open-Meteo Geocoding API](https://open-meteo.com/en/docs/geocoding-api) (CC BY 4.0), based on [GeoNames](https://www.geonames.org/) (CC BY 4.0)
- **Place Summaries, Nearby Landmarks & Article Search**: [Wikipedia](https://en.wikipedia.org/) via the [Wikimedia REST API](https://en.wikipedia.org/api/rest_v1/) (`page/summary`, `page/media-list`) and the [MediaWiki Action API](https://www.mediawiki.org/wiki/API:Main_page) (`generator=search`, `geosearch`) — text licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); every place card links back to its source article
- **Place Photos**: [Wikimedia Commons](https://commons.wikimedia.org/) contributors — each photo is individually licensed (mostly CC BY / CC BY-SA / public domain); the gallery and lightbox link every image to its Commons file page for author and license details
- **Structured Quick Facts (population, area, height, inception, UNESCO status, website)**: [Wikidata](https://www.wikidata.org/) `wbgetentities` (CC0 1.0 Public Domain)
- **Country Flags**: [Flagpedia / FlagCDN](https://flagcdn.com/) (public domain flag artwork)
- **Bundled ISO-3166-1 Country Profiles (`src/data/countries.ts`)**: names, capitals, regions, areas, currencies and languages from [mledoze/countries](https://github.com/mledoze/countries) (ODbL 1.0); population from World Bank WDI `SP.POP.TOTL` (CC BY 4.0)
- **Live Weather Outlook, Sunrise/Sunset & Local Timezone**: [Open-Meteo Weather Forecast API](https://open-meteo.com/) (CC BY 4.0)

## Interface components
- **Liquid Glass UI**: the files in `src/components/liquid-glass/` are copied from [Liquid Glass UI](https://liquidglass.onemorethink.dev/docs) by Bilal Abdullah Gürşen (MIT License)
- **UI SDK** (`@ui-sdk/core`, `@ui-sdk/react`): the behaviour under those components (Apache License 2.0)

## Country boundaries

The optional border layer traces shared land borders from [Natural Earth](https://www.naturalearthdata.com/) 1:110m, version 4.1.0 (public domain), distributed as [world-atlas](https://github.com/topojson/world-atlas) and read with [topojson-client](https://github.com/topojson/topojson-client). These generalized lines are for geographic context. Disputed boundaries and more recent changes may differ from this dataset.

The [ISC license notices](./public/map-licenses.txt) for both packages ship with the app.
