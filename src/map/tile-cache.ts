import { PMTiles, TileType, type Header, type RangeResponse, type Source } from 'pmtiles';
import { t } from '../i18n';

export const TILE_CACHE_BYTES = 32 * 1024 * 1024;
const TILE_CACHE_COUNT = 4096;
export function tileIntersects(z: number, x: number, y: number, bounds: [number, number, number, number]) {
  const n = 2 ** z;
  const latitude = (row: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / n))) * 180 / Math.PI;
  return (x + 1) / n * 360 - 180 >= bounds[0] && x / n * 360 - 180 <= bounds[2]
    && latitude(y) >= bounds[1] && latitude(y + 1) <= bounds[3];
}
type CachedTile = { key: string; data: ArrayBuffer | null; bytes: number; touched: number };
export type CacheUsage = { bytes: number; count: number };

export class TileCache {
  private opening?: Promise<IDBDatabase>;
  constructor(private readonly name = 'mr-sailor-tiles-v1',
    private readonly maxBytes = TILE_CACHE_BYTES, private readonly maxCount = TILE_CACHE_COUNT) {}

  private db() {
    this.opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('meta');
        request.result.createObjectStore('tiles', { keyPath: 'key' }).createIndex('touched', 'touched');
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error(t('cacheBlocked')));
    });
    return this.opening;
  }

  private async read<T>(store: string, key: string): Promise<T | undefined> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly');
      const request = tx.objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      request.onerror = () => reject(request.error);
    });
  }

  header(key: string) { return this.read<Header>('meta', `header:${key}`); }
  metadata(key: string) { return this.read<unknown>('meta', key); }
  async saveMetadata(key: string, value: unknown) {
    const db = await this.db();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  }
  async saveHeader(key: string, header: Header) {
    const db = await this.db();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(header, `header:${key}`);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  }
  async usage(): Promise<CacheUsage> { return await this.read<CacheUsage>('meta', 'usage') ?? { bytes: 0, count: 0 }; }

  async tile(key: string): Promise<CachedTile | undefined> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('tiles', 'readwrite');
      const store = tx.objectStore('tiles');
      const request = store.get(key);
      let tile: CachedTile | undefined;
      request.onsuccess = () => {
        tile = request.result;
        if (tile) store.put({ ...tile, touched: Date.now() });
      };
      tx.oncomplete = () => resolve(tile);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  }

  async saveTile(key: string, data: ArrayBuffer | null) {
    const bytes = data?.byteLength ?? 0;
    if (bytes > this.maxBytes) throw new Error(t('cacheTileTooLarge'));
    const db = await this.db();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['tiles', 'meta'], 'readwrite');
      const tiles = tx.objectStore('tiles');
      const meta = tx.objectStore('meta');
      const previous = tiles.get(key);
      const usageRequest = meta.get('usage');
      usageRequest.onsuccess = () => {
        const usage: CacheUsage = usageRequest.result ?? { bytes: 0, count: 0 };
        usage.bytes += bytes - (previous.result?.bytes ?? 0);
        usage.count += previous.result ? 0 : 1;
        tiles.put({ key, data, bytes, touched: Date.now() } satisfies CachedTile);
        if (usage.bytes <= this.maxBytes && usage.count <= this.maxCount) {
          meta.put(usage, 'usage');
          return;
        }
        const cursor = tiles.index('touched').openCursor();
        cursor.onsuccess = () => {
          const entry = cursor.result;
          if (entry && (usage.bytes > this.maxBytes || usage.count > this.maxCount)) {
            const tile: CachedTile = entry.value;
            entry.delete();
            usage.bytes -= tile.bytes;
            usage.count--;
            entry.continue();
          } else meta.put(usage, 'usage');
        };
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  }
}

export class ProgressivePMTiles extends PMTiles {
  private headerReady?: Promise<Header>;
  constructor(source: string | Source, private readonly local: TileCache,
    private readonly onCacheError: (error: unknown) => void,
    private readonly online = () => navigator.onLine) { super(source); }

  override getHeader(): Promise<Header> {
    this.headerReady ??= this.loadHeader().catch(error => {
      this.headerReady = undefined;
      throw error;
    });
    return this.headerReady;
  }

  private async loadHeader() {
    const key = this.source.getKey();
    const saved = await this.local.header(key).catch(error => { this.onCacheError(error); return undefined; });
    if (saved) return saved;
    if (!this.online()) throw new Error(t('tileNotCached'));
    const header = await super.getHeader();
    const metadata: unknown = await super.getMetadata();
    if (header.specVersion !== 3 || header.tileType !== TileType.Mvt
      || typeof metadata !== 'object' || metadata === null
      || !('version' in metadata) || typeof metadata.version !== 'string' || !metadata.version.startsWith('4.')) {
      throw new Error(t('progressiveSchema'));
    }
    await this.local.saveHeader(key, header).catch(error => this.onCacheError(error));
    return header;
  }

  override async getZxy(z: number, x: number, y: number, signal?: AbortSignal): Promise<RangeResponse | undefined> {
    signal?.throwIfAborted();
    const key = `${this.source.getKey()}:${z}/${x}/${y}`;
    const saved = await this.local.tile(key).catch(error => { this.onCacheError(error); return undefined; });
    signal?.throwIfAborted();
    if (saved) return saved.data === null ? undefined : { data: saved.data };
    if (!this.online()) throw new Error(t('tileNotCached'));
    await this.getHeader();
    signal?.throwIfAborted();
    const tile = await super.getZxy(z, x, y, signal);
    signal?.throwIfAborted();
    await this.local.saveTile(key, tile?.data ?? null).catch(error => this.onCacheError(error));
    return tile;
  }
}
