import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import type { RangeResponse } from 'pmtiles';
import { BlobSource } from './package';
import { ProgressivePMTiles, TileCache } from './tile-cache';
import { CatalogPMTiles, REGIONAL_MAPS } from './catalog';

afterEach(() => vi.useRealTimers());
const cache = (bytes = 100, count = 10) => new TileCache(`tiles-${crypto.randomUUID()}`, bytes, count);
const data = (length: number) => new Uint8Array(length).buffer;

it('evicts least recently used tiles and caps both bytes and empty-tile count', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const store = cache(6, 2);
  await store.saveTile('a', data(3));
  vi.advanceTimersByTime(10);
  await store.saveTile('b', data(3));
  vi.advanceTimersByTime(10);
  await store.tile('a');
  vi.advanceTimersByTime(10);
  await store.saveTile('c', data(3));
  expect(await store.tile('b')).toBeUndefined();
  expect(await store.tile('a')).toBeDefined();
  expect(await store.usage()).toEqual({ bytes: 6, count: 2 });
  vi.advanceTimersByTime(10);
  await store.saveTile('empty', null);
  expect((await store.usage()).count).toBe(2);
  expect((await store.usage()).bytes).toBeLessThanOrEqual(6);
  await expect(store.saveTile('huge', data(7))).rejects.toThrow('limite');
});

it('updates accounting atomically under concurrent writes and replacement', async () => {
  const store = cache(8, 3);
  await Promise.all([store.saveTile('a', data(3)), store.saveTile('b', data(3)), store.saveTile('c', data(3))]);
  expect(await store.usage()).toEqual({ bytes: 6, count: 2 });
  await store.saveTile('c', data(1));
  expect(await store.usage()).toEqual({ bytes: 4, count: 2 });
});

it('reopens cached real tiles and metadata offline without reading the archive', async () => {
  const file = await readFile('public\\maps\\ubatuba.pmtiles');
  const store = cache(1024 * 1024);
  const errors = vi.fn();
  const source = new BlobSource(new Blob([Uint8Array.from(file).buffer]), 'fixture-v1');
  const first = new ProgressivePMTiles(source, store, errors, () => true);
  const tile = await first.getZxy(12, 1535, 2323);
  expect(tile?.data.byteLength).toBeGreaterThan(0);
  const fail = vi.spyOn(source, 'getBytes').mockRejectedValue(new Error('network disabled'));
  const reopened = new ProgressivePMTiles(source, store, errors, () => false);
  expect((await reopened.getHeader()).maxZoom).toBe(14);
  expect(await reopened.getZxy(12, 1535, 2323)).toEqual({ data: tile!.data });
  await expect(reopened.getZxy(14, 6142, 9294)).rejects.toThrow('não está salvo');
  expect(fail).not.toHaveBeenCalled();
  expect(errors).not.toHaveBeenCalled();
});

it('aborted requests do not enter the cache and versions do not share tiles', async () => {
  const file = await readFile('public\\maps\\ubatuba.pmtiles');
  const store = cache(1024 * 1024);
  const first = new ProgressivePMTiles(new BlobSource(new Blob([Uint8Array.from(file).buffer]), 'v1'), store, vi.fn(), () => true);
  const controller = new AbortController();
  controller.abort();
  await expect(first.getZxy(12, 1535, 2323, controller.signal)).rejects.toThrow();
  expect(await store.usage()).toEqual({ bytes: 0, count: 0 });
  await first.getZxy(12, 1535, 2323);
  const next = new ProgressivePMTiles(new BlobSource(new Blob([Uint8Array.from(file).buffer]), 'v2'), store, vi.fn(), () => false);
  await expect(next.getZxy(12, 1535, 2323)).rejects.toThrow('não está salvo');
});

it('reports persistence failures but still serves the real online tile', async () => {
  const file = await readFile('public\\maps\\ubatuba.pmtiles');
  const store = cache(1024 * 1024);
  vi.spyOn(store, 'saveTile').mockRejectedValue(new DOMException('Full', 'QuotaExceededError'));
  const errors = vi.fn();
  const reader = new ProgressivePMTiles(new BlobSource(new Blob([Uint8Array.from(file).buffer]), 'quota'), store, errors, () => true);
  expect((await reader.getZxy(12, 1535, 2323))?.data.byteLength).toBeGreaterThan(0);
  expect(errors).toHaveBeenCalledOnce();
  expect(await store.usage()).toEqual({ bytes: 0, count: 0 });
});

it('selects neighboring packages and prefers a complete local package', async () => {
  const regions = await Promise.all(REGIONAL_MAPS.map(async region => ({
    ...region, reader: new ProgressivePMTiles(new BlobSource(new Blob([Uint8Array.from(await readFile(`public\\maps\\${region.file}`)).buffer]),
      region.file), cache(1024 * 1024), vi.fn(), () => true),
  })));
  const fallback = vi.fn(async (): Promise<RangeResponse | undefined> => undefined);
  const reader = new CatalogPMTiles(regions, fallback);
  const local = data(3);
  fallback.mockResolvedValueOnce({ data: local });
  expect(await reader.getZxy(12, 1535, 2323)).toEqual({ data: local });
  const z = 12, lng = -45.4, lat = -23.8;
  const x = Math.floor((lng + 180) / 360 * 2 ** z);
  const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
  expect((await reader.getZxy(z, x, y))?.data.byteLength).toBeGreaterThan(0);
  expect(await reader.getZxy(12, 0, 0)).toBeUndefined();
  const header = await regions[0].reader.getHeader();
  const imported = new CatalogPMTiles(regions, fallback, async () => ({ ...header, minLon: -81, maxLon: -79, minLat: 25, maxLat: 27 }));
  expect(await imported.getHeader()).toMatchObject({ minLon: -81, maxLat: 27 });
});
