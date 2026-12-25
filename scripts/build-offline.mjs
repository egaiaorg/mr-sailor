import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

async function list(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await list(path));
    else output.push(path);
  }
  return output;
}
const files = (await list('dist')).filter(file => !file.endsWith('.pmtiles') && !file.endsWith('sw.js'));
const urls = files.map(file => file.slice(5).replaceAll('\\', '/'));
const hash = createHash('sha256');
for (const file of files) hash.update(await readFile(file));
const version = hash.digest('hex').slice(0, 16);
const sw = `
const scope = self.registration.scope;
const PREFIX = 'mr-sailor-shell-' + encodeURIComponent(new URL(scope).pathname) + '-';
const CACHE = PREFIX + '${version}';
const SHELL = ${JSON.stringify(urls)};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(path => new URL(path, scope).href))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== new URL(scope).origin || !url.href.startsWith(scope)
    || request.headers.has('range') || url.pathname.endsWith('.pmtiles')) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    if (request.mode === 'navigate') {
      try { return await fetch(request); }
      catch { return await cache.match(new URL('index.html', scope).href, { ignoreVary: true }) || Response.error(); }
    }
    return await cache.match(request, { ignoreSearch: true, ignoreVary: true }) || fetch(request);
  }));
});
`;
await writeFile('dist/sw.js', sw);
console.log(`Offline shell: ${urls.length} local resources, version ${version}. Map packages remain in IndexedDB.`);
