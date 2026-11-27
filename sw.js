const cacheName = 'my-en-shell-v2.1.1';
const assets = ['./', './index.html', './styles.css?v=2.1.1', './manifest.json', './js/app.js?v=2.1.1',
  './js/sync.js?v=2.1.1', './js/firebase-config.js', './data/words.json', './data/grammar.json',
  './icons/favicon.svg','./icons/favicon.svg?v=2.0.0','./icons/apple.png?v=2.0.0','./icons/apple.png','./icons/192.png','./icons/512.png'];
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await cache.addAll(assets.map(path => new Request(path,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith('my-en-shell-') && name !== cacheName) await caches.delete(name);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(request,{cache:'no-store'});
      if (response.ok) await cache.put(request,response.clone());
      return response;
    } catch (error) {
      const saved = await cache.match(request) || (request.mode === 'navigate' && await cache.match('./index.html'));
      if (saved) return saved;
      throw error;
    }
  })());
});
