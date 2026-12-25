import { t } from '../i18n';
import { TileCache, TILE_CACHE_BYTES } from './tile-cache';

export const GLOBAL_METADATA_URL = 'https://tiles.openfreemap.org/planet';
export type GlobalSource = { template: string; minZoom: number; maxZoom: number };
const TEMPLATE = /^https:\/\/tiles\.openfreemap\.org\/planet\/[A-Za-z0-9_-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/;

export function isGlobalSource(value: unknown): value is GlobalSource {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<GlobalSource>;
  return typeof v.template === 'string' && TEMPLATE.test(v.template)
    && Number.isInteger(v.minZoom) && Number.isInteger(v.maxZoom)
    && typeof v.minZoom === 'number' && typeof v.maxZoom === 'number'
    && v.minZoom >= 0 && v.maxZoom <= 14 && v.minZoom <= v.maxZoom;
}

export function parseGlobalSource(value: unknown): GlobalSource {
  if (typeof value !== 'object' || value === null) throw new Error(t('globalInvalid'));
  const v = value as Record<string, unknown>;
  const layers = v.vector_layers;
  if (!Array.isArray(v.tiles) || !Array.isArray(layers)
    || !['water', 'waterway', 'transportation', 'place', 'building'].every(id =>
      layers.some(layer => typeof layer === 'object' && layer !== null && layer.id === id))) {
    throw new Error(t('globalInvalid'));
  }
  const source = { template: v.tiles[0], minZoom: v.minzoom, maxZoom: v.maxzoom };
  if (!isGlobalSource(source)) throw new Error(t('globalInvalid'));
  return source;
}

type WaitingRequest = {
  signal: AbortSignal; resume: () => void; cancel: () => void;
};
export class TileRequests {
  private running = 0;
  private waiting: WaitingRequest[] = [];

  async run<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      if (this.running < 4) { this.running++; resolve(); return; }
      const entry: WaitingRequest = {
        signal, resume: resolve,
        cancel: () => {
          this.waiting = this.waiting.filter(item => item !== entry);
          reject(signal.reason);
        },
      };
      this.waiting.push(entry);
      signal.addEventListener('abort', entry.cancel, { once: true });
    });
    try { signal.throwIfAborted(); return await action(); }
    finally {
      this.running--;
      const next = this.waiting.shift();
      if (next) {
        next.signal.removeEventListener('abort', next.cancel);
        this.running++;
        next.resume();
      }
    }
  }
}

export class DownloadBudget {
  private count = 0;
  private bytes = 0;
  record(bytes: number) {
    this.count++;
    this.bytes += bytes;
    return this.count <= 3000 && this.bytes <= TILE_CACHE_BYTES;
  }
}

async function bodyBytes(response: Response, signal: AbortSignal, limit: number) {
  if (!response.body) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new Error(t('globalResponseTooLarge'));
      chunks.push(value.slice());
    }
  } finally { await reader.cancel(); }
  const data = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  return data.buffer;
}

export class GlobalMap {
  private requests = new TileRequests();
  private budget?: DownloadBudget;
  private limitReported = false;
  constructor(private readonly cache: TileCache, private readonly onCacheError: (error: unknown) => void,
    private readonly onLimit: () => void, private readonly online = () => navigator.onLine) {}

  beginDownload() { this.budget = new DownloadBudget(); this.limitReported = false; }
  stopDownload() { this.budget = undefined; }

  async source(signal: AbortSignal, refresh = false): Promise<GlobalSource> {
    signal.throwIfAborted();
    const saved = await this.cache.metadata('openfreemap-source').catch(error => {
      this.onCacheError(error); return undefined;
    });
    if (isGlobalSource(saved) && (!refresh || !this.online())) return saved;
    if (!this.online()) throw new Error(t('gpsMapNeedsConnection'));
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const source = await this.requests.run(timeout, async () => {
      const response = await fetch(GLOBAL_METADATA_URL, {
        signal: timeout, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin',
      });
      if (!response.ok) throw new Error(t('globalRequestFailed'));
      return parseGlobalSource(JSON.parse(new TextDecoder().decode(await bodyBytes(response, timeout, 256 * 1024))));
    });
    signal.throwIfAborted();
    await this.cache.saveMetadata('openfreemap-source', source).catch(error => this.onCacheError(error));
    return source;
  }

  async tile(template: string, z: number, x: number, y: number, signal: AbortSignal): Promise<Uint8Array> {
    if (!TEMPLATE.test(template) || ![z, x, y].every(Number.isInteger)
      || z < 0 || z > 14 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
      throw new Error(t('globalInvalid'));
    }
    signal.throwIfAborted();
    const key = `openfreemap:${template}:${z}/${x}/${y}`;
    const saved = await this.cache.tile(key).catch(error => { this.onCacheError(error); return undefined; });
    signal.throwIfAborted();
    if (saved) return new Uint8Array(saved.data ?? new ArrayBuffer(0));
    if (!this.online()) throw new Error(t('tileNotCached'));
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    const budget = this.budget;
    return this.requests.run(timeout, async () => {
      const url = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
      const response = await fetch(url, {
        signal: timeout, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin',
      });
      if (!response.ok || /text|json/i.test(response.headers.get('content-type') ?? '')) {
        throw new Error(t('globalRequestFailed'));
      }
      const data = await bodyBytes(response, timeout, 2 * 1024 * 1024);
      signal.throwIfAborted();
      if (budget && budget === this.budget) {
        if (budget.record(data.byteLength)) {
          await this.cache.saveTile(key, data).catch(error => this.onCacheError(error));
        } else if (!this.limitReported) { this.limitReported = true; this.onLimit(); }
      }
      return new Uint8Array(data);
    });
  }
}
