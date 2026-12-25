import { PMTiles, TileType, type Source, type RangeResponse } from 'pmtiles';
import type { MapPackage } from '../storage/database';

export const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
export const UBATUBA_BOUNDS: [number, number, number, number] = [-45.25, -23.85, -44.55, -23.15];

export class BlobSource implements Source {
  constructor(private readonly blob: Blob, private readonly key: string) {}
  getKey() { return this.key; }
  async getBytes(offset: number, length: number, signal?: AbortSignal): Promise<RangeResponse> {
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length)
      || offset < 0 || length < 0
      || (offset + length > this.blob.size && !(offset === 0 && length === 16384))) {
      throw new Error('O arquivo PMTiles está truncado ou contém intervalos inválidos.');
    }
    const data = await this.blob.slice(offset, offset + length).arrayBuffer();
    signal?.throwIfAborted();
    return { data };
  }
}

export async function inspectPackage(blob: Blob, name: string, signal?: AbortSignal): Promise<MapPackage> {
  if (blob.size < 127 || blob.size > MAX_PACKAGE_BYTES) {
    throw new Error('O pacote deve ser um PMTiles completo de até 100 MiB.');
  }
  signal?.throwIfAborted();
  const pm = new PMTiles(new BlobSource(blob, `inspection-${crypto.randomUUID()}`));
  const header = await pm.getHeader();
  const metadata: unknown = await pm.getMetadata();
  if (header.specVersion !== 3 || header.tileType !== TileType.Mvt) {
    throw new Error('Use PMTiles v3 com tiles vetoriais MVT e schema Protomaps v4.');
  }
  const sections: [number, number | undefined][] = [
    [header.rootDirectoryOffset, header.rootDirectoryLength],
    [header.jsonMetadataOffset, header.jsonMetadataLength],
    [header.leafDirectoryOffset, header.leafDirectoryLength],
    [header.tileDataOffset, header.tileDataLength],
  ];
  if (sections.some(([offset, length]) => !Number.isSafeInteger(offset) || typeof length !== 'number'
    || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > blob.size)) {
    throw new Error('Arquivo PMTiles incompleto; o mapa anterior foi preservado.');
  }
  if (typeof metadata !== 'object' || metadata === null) throw new Error('Metadados ausentes.');
  const meta = metadata as Record<string, unknown>;
  const layers = meta.vector_layers;
  if (typeof meta.version !== 'string' || !meta.version.startsWith('4.') || !Array.isArray(layers)
    || !['earth', 'water', 'places', 'roads'].every(id =>
      layers.some(layer => typeof layer === 'object' && layer !== null && layer.id === id))) {
    throw new Error('Schema incompatível. Importe um mapa base Protomaps v4 (earth, water, roads e places).');
  }
  const bounds: [number, number, number, number] = [header.minLon, header.minLat, header.maxLon, header.maxLat];
  if (!bounds.every(Number.isFinite) || bounds[0] >= bounds[2] || bounds[1] >= bounds[3]
    || bounds[0] < -180 || bounds[2] > 180 || bounds[1] < -85.0511287 || bounds[3] > 85.0511287
    || header.maxZoom < header.minZoom || header.maxZoom > 24) {
    throw new Error('Cobertura ou níveis de zoom inválidos.');
  }
  // Read an actual center tile as well as metadata before committing the package.
  const zoom = Math.min(10, header.maxZoom);
  const centerLng = (bounds[0] + bounds[2]) / 2;
  const centerLat = (bounds[1] + bounds[3]) / 2 * Math.PI / 180;
  const x = Math.floor((centerLng + 180) / 360 * 2 ** zoom);
  const y = Math.floor((1 - Math.asinh(Math.tan(centerLat)) / Math.PI) / 2 * 2 ** zoom);
  if (!await pm.getZxy(zoom, x, y, signal)) {
    throw new Error('O pacote não contém cartografia no centro de sua cobertura.');
  }
  signal?.throwIfAborted();
  return {
    id: 'active', blob, name: name.slice(0, 120), bounds,
    minZoom: header.minZoom, maxZoom: header.maxZoom,
    dataDate: typeof meta['planetiler:osm:osmosisreplicationtime'] === 'string'
      ? meta['planetiler:osm:osmosisreplicationtime'] : null,
    savedAt: new Date().toISOString(),
  };
}

export async function checkSpace(bytes: number) {
  if (!navigator.storage?.estimate) return;
  const { quota, usage } = await navigator.storage.estimate();
  if (quota !== undefined && usage !== undefined && quota - usage < bytes * 1.25) {
    throw new Error('Não há espaço estimado suficiente para o pacote. Libere armazenamento antes de continuar.');
  }
}

export async function downloadPackage(url: URL, expectedBytes: number, hash: string,
  signal: AbortSignal, onProgress: (progress: number) => void): Promise<Blob> {
  await checkSpace(expectedBytes);
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok || response.status === 206 || !response.body) {
    throw new Error('Não foi possível baixar o arquivo completo. Verifique a conexão e a hospedagem.');
  }
  const reader = response.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let received = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > expectedBytes || received > MAX_PACKAGE_BYTES) throw new Error('O tamanho do mapa não corresponde ao manifesto.');
      chunks.push(value.slice().buffer);
      onProgress(Math.min(100, Math.floor(received / expectedBytes * 100)));
    }
  } finally { await reader.cancel(); }
  if (received !== expectedBytes) throw new Error('Download incompleto. O mapa anterior foi preservado.');
  const blob = new Blob(chunks, { type: 'application/vnd.pmtiles' });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const actual = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  if (actual !== hash) throw new Error('A integridade do mapa não foi confirmada. Baixe novamente.');
  signal.throwIfAborted();
  return blob;
}
