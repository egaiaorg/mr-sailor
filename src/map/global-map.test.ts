import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { DownloadBudget, GlobalMap, GLOBAL_METADATA_URL, parseGlobalSource, TileRequests } from './global-map';
import { TileCache, TILE_CACHE_BYTES } from './tile-cache';

afterEach(() => vi.unstubAllGlobals());
const signal = () => new AbortController().signal;
const cache = () => new TileCache(`global-${crypto.randomUUID()}`);
const metadata = async () => JSON.parse(await readFile('e2e\\fixtures\\openfreemap-tilejson.json', 'utf8'));

it('accepts the actual global index and rejects unexpected hosts and incompatible layers', async () => {
  const value = await metadata();
  expect(parseGlobalSource(value).maxZoom).toBe(14);
  expect(() => parseGlobalSource({ ...value, tiles: [value.tiles[0].replace('tiles.openfreemap.org', 'other.example')] })).toThrow('inválido');
  expect(() => parseGlobalSource({ ...value, vector_layers: [] })).toThrow('inválido');
});

it('stores only user-started downloads, reopens a real tile offline and isolates source versions', async () => {
  const index = await metadata();
  const bytes = Uint8Array.from(await readFile('e2e\\fixtures\\miami-12-1135-1744.pbf')).buffer;
  const fetcher = vi.fn(async (url: string | URL | Request) => String(url) === GLOBAL_METADATA_URL
    ? new Response(JSON.stringify(index)) : new Response(bytes, { headers: { 'Content-Type': 'application/vnd.mapbox-vector-tile' } }));
  vi.stubGlobal('fetch', fetcher);
  const store = cache(), errors = vi.fn();
  const online = new GlobalMap(store, errors, vi.fn(), () => true);
  const source = await online.source(signal());
  await online.tile(source.template, 12, 1135, 1744, signal());
  expect(await store.usage()).toEqual({ count: 0, bytes: 0 });
  online.beginDownload();
  expect((await online.tile(source.template, 12, 1135, 1744, signal())).byteLength).toBe(bytes.byteLength);
  expect(await store.usage()).toEqual({ count: 1, bytes: bytes.byteLength });
  const offline = new GlobalMap(store, errors, vi.fn(), () => false);
  fetcher.mockClear();
  expect(await offline.source(signal())).toEqual(source);
  expect((await offline.tile(source.template, 12, 1135, 1744, signal())).buffer).toEqual(bytes);
  await expect(offline.tile(source.template, 13, 2270, 3488, signal())).rejects.toThrow('não está salvo');
  await expect(offline.tile(source.template.replace('20261220', '20261227'), 12, 1135, 1744, signal())).rejects.toThrow('não está salvo');
  expect(fetcher).not.toHaveBeenCalled();
  expect(errors).not.toHaveBeenCalled();
});

it('reports unavailable or invalid responses without storing a fake map', async () => {
  const offline = new GlobalMap(cache(), vi.fn(), vi.fn(), () => false);
  await expect(offline.source(signal())).rejects.toThrow('Conecte-se');
  const store = cache(), online = new GlobalMap(store, vi.fn(), vi.fn(), () => true);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('Unavailable', { status: 503 })));
  await expect(online.source(signal())).rejects.toThrow('indisponível');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>not a tile</html>', { headers: { 'Content-Type': 'text/html' } })));
  const source = parseGlobalSource(await metadata());
  online.beginDownload();
  await expect(online.tile(source.template, 12, 1135, 1744, signal())).rejects.toThrow('indisponível');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(2 * 1024 * 1024 + 1),
    { headers: { 'Content-Type': 'application/vnd.mapbox-vector-tile' } })));
  await expect(online.tile(source.template, 12, 1135, 1744, signal())).rejects.toThrow('excedeu');
  expect(await store.usage()).toEqual({ bytes: 0, count: 0 });
});

it('limits the download to 3000 tiles and 32 MiB', () => {
  const tiles = new DownloadBudget();
  for (let i = 0; i < 3000; i++) expect(tiles.record(0)).toBe(true);
  expect(tiles.record(0)).toBe(false);
  const bytes = new DownloadBudget();
  expect(bytes.record(TILE_CACHE_BYTES)).toBe(true);
  expect(bytes.record(1)).toBe(false);
});

it('runs at most four requests and removes cancelled queued work without losing slots', async () => {
  const requests = new TileRequests();
  const controllers = Array.from({ length: 6 }, () => new AbortController());
  const release: (() => void)[] = [];
  let active = 0, peak = 0;
  const work = controllers.map(controller => requests.run(controller.signal, async () => {
    active++; peak = Math.max(peak, active);
    await new Promise<void>(resolve => release.push(resolve));
    active--;
  }).then(() => true, () => false));
  await vi.waitFor(() => expect(release).toHaveLength(4));
  controllers[4].abort();
  release.slice(0, 4).forEach(resolve => resolve());
  await vi.waitFor(() => expect(release).toHaveLength(5));
  release[4]();
  expect(await Promise.all(work)).toEqual([true, true, true, true, false, true]);
  expect(peak).toBe(4);
});
