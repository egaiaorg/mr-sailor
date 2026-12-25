import { PMTiles, type Header, type RangeResponse } from 'pmtiles';
import { tileIntersects } from './tile-cache';

export const CATALOG_KEY = 'mr-sailor-coast-20261225-v1';
export const REGIONAL_MAPS: { file: string; bounds: [number, number, number, number] }[] = [
  { file: 'ubatuba.pmtiles', bounds: [-45.25, -23.85, -44.55, -23.15] },
  { file: 'sao-sebastiao.pmtiles', bounds: [-46.15, -24.25, -45.15, -23.25] },
  { file: 'paraty-angra.pmtiles', bounds: [-44.65, -23.65, -43.9, -22.65] },
];
export const CATALOG_INFO = { bounds: [-46.15, -24.25, -43.9, -22.65] as [number, number, number, number], minZoom: 0, maxZoom: 14 };

export function inCatalog(lng: number, lat: number) {
  return REGIONAL_MAPS.some(({ bounds: [w, s, e, n] }) => lng >= w && lng <= e && lat >= s && lat <= n);
}

export class CatalogPMTiles extends PMTiles {
  constructor(private readonly regions: { reader: PMTiles; bounds: [number, number, number, number] }[],
    private readonly fallback: (z: number, x: number, y: number, signal?: AbortSignal) => Promise<RangeResponse | undefined>,
    private readonly localHeader?: () => Promise<Header> | undefined) {
    super(CATALOG_KEY);
  }

  override async getHeader() {
    const header = await (this.localHeader?.() ?? this.regions[0].reader.getHeader());
    const [w, s, e, n] = CATALOG_INFO.bounds;
    return { ...header, minLon: Math.min(w, header.minLon), minLat: Math.min(s, header.minLat),
      maxLon: Math.max(e, header.maxLon), maxLat: Math.max(n, header.maxLat), minZoom: 0, maxZoom: 14 };
  }

  override async getZxy(z: number, x: number, y: number, signal?: AbortSignal): Promise<RangeResponse | undefined> {
    signal?.throwIfAborted();
    const saved = await this.fallback(z, x, y, signal);
    signal?.throwIfAborted();
    if (saved) return saved;
    const region = this.regions.find(item => tileIntersects(z, x, y, item.bounds));
    return region?.reader.getZxy(z, x, y, signal);
  }
}
