# Third-party notices

## Regional basemap

`public/maps/ubatuba.pmtiles`, `public/maps/sao-sebastiao.pmtiles` and `public/maps/paraty-angra.pmtiles` are regional extractions of **Protomaps Basemap v4.15.2**, from `https://build.protomaps.com/20261225.pmtiles`. OSM replication timestamp: `2026-12-25T04:00:00Z`. Maximum zoom 14. Bounds respectively: `-45.25,-23.85,-44.55,-23.15`; `-46.15,-24.25,-45.15,-23.25`; `-44.65,-23.65,-43.9,-22.65`.

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). OpenStreetMap data is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Protomaps distributes its basemap as an ODbL Produced Work; attribution must remain visible. [Distribution documentation](https://docs.protomaps.com/basemaps/downloads). The source also contains Natural Earth public-domain data.

The app does not download or prefetch public OSM raster tile services. Redistribution of this package does not imply that it is an official nautical chart.

## Global vector basemap

Outside locally available coverage, the application requests vector tiles from
[OpenFreeMap](https://openfreemap.org/), using the [OpenMapTiles schema](https://openmaptiles.org/).
© OpenMapTiles and © OpenStreetMap contributors. OpenStreetMap data is licensed
under ODbL 1.0; attribution remains visible in the map.
Public-service use and bounded offline downloads follow the
[OpenFreeMap terms](https://openfreemap.org/tos/). This service has no SLA and
does not provide official nautical charts.

`e2e/fixtures/openfreemap-tilejson.json` is the actual index from
`https://tiles.openfreemap.org/planet`.
`e2e/fixtures/miami-12-1135-1744.pbf` is an unmodified test tile from
`https://tiles.openfreemap.org/planet/20261220_080001_pt/12/1135/1744.pbf`.
Keep the same data attributions when redistributing these test fixtures.

## Glyphs

`public/fonts/Noto Sans Regular` contains Noto Sans glyph PBFs from [Protomaps basemap assets](https://github.com/protomaps/basemaps-assets), covering the included Unicode ranges. Noto font software is distributed under the SIL Open Font License 1.1. The full copyright notice and license are retained in `public/fonts/OFL.txt`.

## Runtime libraries

- [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js): BSD-3-Clause. Map rendering.
- [PMTiles JavaScript](https://github.com/protomaps/PMTiles): BSD-3-Clause. Archive reader and MapLibre protocol.

The full runtime library notices are retained in `public/licenses/maplibre.txt` and `public/licenses/pmtiles.txt`, and included in the production output. Keep these notices when redistributing the compiled application. The UI icons and basemap style in this project were authored for this application; no external sprite or icon CDN is used.
