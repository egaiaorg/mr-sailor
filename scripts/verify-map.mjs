import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PMTiles } from 'pmtiles';
import { join } from 'node:path';

const samples = {
  ubatuba: [[-45.071, -23.44, 'Ubatuba'], [-45.055, -23.545, 'Ilha Anchieta'], [-44.9, -23.5, 'Offshore']],
  'sao-sebastiao': [[-45.405, -23.803, 'São Sebastião'], [-45.358, -23.778, 'Ilhabela'], [-45.6, -23.65, 'Caraguatatuba']],
  'paraty-angra': [[-44.63, -23.23, 'Paraty coast'], [-44.319, -23.006, 'Angra dos Reis'], [-44.23, -23.15, 'Ilha Grande']],
};
for (const [id, points] of Object.entries(samples)) {
  const manifest = JSON.parse(await readFile(join('public', 'maps', `${id}.json`), 'utf8'));
  const file = await readFile(join('public', 'maps', manifest.file));
  if (file.length !== manifest.bytes || createHash('sha256').update(file).digest('hex') !== manifest.sha256) {
    throw new Error('Regional map does not match its manifest.');
  }
  const pm = new PMTiles({
    getKey: () => id,
    getBytes: async (offset, length) => {
      if (offset + length > file.length) throw new Error('Truncated map');
      return { data: Uint8Array.from(file.subarray(offset, offset + length)).buffer };
    },
  });
  const header = await pm.getHeader();
  const metadata = await pm.getMetadata();
  if (header.specVersion !== 3 || header.tileType !== 1 || header.maxZoom !== 14) throw new Error('Unexpected PMTiles header');
  const bounds = [header.minLon, header.minLat, header.maxLon, header.maxLat];
  if (bounds.some((value, i) => Math.abs(value - manifest.bounds[i]) > 1e-6)
    || metadata['planetiler:osm:osmosisreplicationtime'] !== manifest.dataDate) throw new Error('Incorrect map coverage or date');
  for (const [lng, lat, name] of points) {
    const z = 12;
    const x = Math.floor((lng + 180) / 360 * 2 ** z);
    const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
    const tile = await pm.getZxy(z, x, y);
    if (!tile || !tile.data.byteLength) throw new Error(`Missing tile at ${name}`);
    console.log(`${name}: ${tile.data.byteLength} decompressed bytes`);
  }
  console.log(`Verified ${id}: ${file.length} bytes. OSM date: ${metadata['planetiler:osm:osmosisreplicationtime']}.`);
}
