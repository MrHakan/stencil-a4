/* Offline copy of the app. Always asks the network first, so an update is never
   hidden behind the cache; the cache answers when there is no connection. */
const CACHE = 'stencil-maker';
const FILES = [
  './', 'css/type.css', 'css/app.css', 'manifest.webmanifest', 'assets/icon.svg',
  ...['path', 'plate', 'face', 'fontfile', 'layout', 'sheets', 'output', 'store', 'mat', 'app'].map(f => `js/${f}.js`),
  ...['nationalpark', 'blackops', 'bigshoulders', 'saira', 'sticknobills', 'emblema', 'stardos'].map(f => `fonts/${f}.js`)
];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request);
      if (fresh.ok) e.waitUntil(cache.put(e.request, fresh.clone()));
      return fresh;
    } catch (error) {
      const kept = await cache.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' && await cache.match('./'));
      if (kept) return kept;
      throw error;
    }
  })());
});
