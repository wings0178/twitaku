const CACHE = 'twitaku-shell-__BUILD__';
const shell = __ASSETS__;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('twitaku-shell-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  const scope = self.registration.scope;
  const helpPage = ['help', 'help.html'].some(path => new URL(path, scope).pathname === url.pathname);
  const asset = event.request.mode === 'navigate'
    ? (helpPage ? './help.html' : './')
    : shell.find(path => new URL(path, scope).href === url.href);
  if (!asset) return;
  // Pages deploys atomically. Prefer the current deployment and use its cached shell offline.
  event.respondWith(fetch(event.request).catch(() => caches.open(CACHE).then(cache => cache.match(asset))));
});
