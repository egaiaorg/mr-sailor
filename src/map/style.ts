import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import type { MapPackage } from '../storage/database';
import { getLanguage } from '../i18n';
import type { GlobalSource } from './global-map';

export function placeLabel(global = false): ExpressionSpecification {
  return global
    ? ['coalesce', ['get', `name:${getLanguage()}`], ['get', 'name:latin'], ['get', 'name_en'], ['get', 'name']]
    : ['coalesce', ['get', `name:${getLanguage()}`], ['get', 'name']];
}

export function mapStyle(sourceUrl: string | null, info: Pick<MapPackage, 'bounds' | 'minZoom' | 'maxZoom'> | null): StyleSpecification {
  const style: StyleSpecification = {
    version: 8,
    glyphs: `${new URL(`${import.meta.env.BASE_URL}fonts/`, document.baseURI).href}{fontstack}/{range}.pbf`,
    sources: {},
    layers: [{ id: 'sea', type: 'background', paint: { 'background-color': '#b8d7da' } }],
  };
  if (!sourceUrl || !info) return style;
  style.sources.basemap = {
    type: 'vector', url: sourceUrl, bounds: info.bounds, minzoom: info.minZoom, maxzoom: info.maxZoom,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · Natural Earth · Protomaps',
  };
  style.layers.push(
    { id: 'earth', type: 'fill', source: 'basemap', 'source-layer': 'earth', paint: { 'fill-color': '#f1f0e4' } },
    { id: 'green', type: 'fill', source: 'basemap', 'source-layer': 'landuse',
      filter: ['in', 'kind', 'forest', 'wood', 'nature_reserve', 'park', 'national_park'],
      paint: { 'fill-color': '#d5dfcb', 'fill-opacity': 0.75 } },
    { id: 'water', type: 'fill', source: 'basemap', 'source-layer': 'water',
      filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': '#b8d7da' } },
    { id: 'streams', type: 'line', source: 'basemap', 'source-layer': 'water',
      filter: ['==', '$type', 'LineString'], paint: { 'line-color': '#a1c7ce', 'line-width': 1 } },
    { id: 'coast', type: 'line', source: 'basemap', 'source-layer': 'earth',
      paint: { 'line-color': '#8eaaa2', 'line-width': 0.8 } },
    { id: 'roads', type: 'line', source: 'basemap', 'source-layer': 'roads', minzoom: 10,
      filter: ['in', 'kind', 'highway', 'major_road', 'minor_road'],
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 2.5] } },
    { id: 'buildings', type: 'fill', source: 'basemap', 'source-layer': 'buildings', minzoom: 13,
      paint: { 'fill-color': '#d3d0c2' } },
    { id: 'places', type: 'symbol', source: 'basemap', 'source-layer': 'places',
      layout: {
        'text-field': placeLabel(),
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 13, 15],
        'text-max-width': 9,
      },
      paint: { 'text-color': '#355151', 'text-halo-color': '#f1f0e4', 'text-halo-width': 1.6 } },
    { id: 'coastal-labels', type: 'symbol', source: 'basemap', 'source-layer': 'pois', minzoom: 11,
      filter: ['in', 'kind', 'beach', 'island', 'marina', 'harbour'],
      layout: {
        'text-field': placeLabel(),
        'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-width': 10,
      },
      paint: { 'text-color': '#517476', 'text-halo-color': '#f1f0e4', 'text-halo-width': 1.4 } },
  );
  return style;
}

export function globalMapStyle(source: GlobalSource): StyleSpecification {
  const style = mapStyle(null, null);
  style.layers[0] = { id: 'sea', type: 'background', paint: { 'background-color': '#f1f0e4' } };
  style.sources.basemap = {
    type: 'vector',
    tiles: [`sailor://global/${encodeURIComponent(source.template)}/{z}/{x}/{y}`],
    minzoom: source.minZoom, maxzoom: source.maxZoom,
    attribution: '<a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> · © <a href="https://openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
  };
  style.layers.push(
    { id: 'green', type: 'fill', source: 'basemap', 'source-layer': 'landcover',
      filter: ['in', 'class', 'wood', 'forest'], paint: { 'fill-color': '#d5dfcb', 'fill-opacity': 0.75 } },
    { id: 'water', type: 'fill', source: 'basemap', 'source-layer': 'water',
      paint: { 'fill-color': '#b8d7da' } },
    { id: 'coast', type: 'line', source: 'basemap', 'source-layer': 'water',
      paint: { 'line-color': '#8eaaa2', 'line-width': 0.8 } },
    { id: 'streams', type: 'line', source: 'basemap', 'source-layer': 'waterway',
      paint: { 'line-color': '#a1c7ce', 'line-width': 1 } },
    { id: 'roads', type: 'line', source: 'basemap', 'source-layer': 'transportation', minzoom: 10,
      filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'],
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 2.5] } },
    { id: 'buildings', type: 'fill', source: 'basemap', 'source-layer': 'building', minzoom: 13,
      paint: { 'fill-color': '#d3d0c2' } },
    { id: 'places', type: 'symbol', source: 'basemap', 'source-layer': 'place',
      layout: { 'text-field': placeLabel(true), 'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 13, 15], 'text-max-width': 9 },
      paint: { 'text-color': '#355151', 'text-halo-color': '#f1f0e4', 'text-halo-width': 1.6 } },
    { id: 'coastal-labels', type: 'symbol', source: 'basemap', 'source-layer': 'poi', minzoom: 13,
      filter: ['in', 'class', 'harbor', 'marina', 'beach'],
      layout: { 'text-field': placeLabel(true), 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-width': 10 },
      paint: { 'text-color': '#517476', 'text-halo-color': '#f1f0e4', 'text-halo-width': 1.4 } },
  );
  return style;
}
