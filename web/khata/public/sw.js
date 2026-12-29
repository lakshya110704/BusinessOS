// Lets the app open without internet. Always prefers the network, so a new version
// shows up on the next load; the saved copy is only a fallback. API calls are untouched.
const CACHE = 'khata-shell-v1';
const SHELL = ['./', 'app.js', 'shop.js', 'ledger.js', 'parser.js', 'speech.js', 'styles.css', 'icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', ev => ev.waitUntil(self.clients.claim()));

self.addEventListener('fetch', ev => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  ev.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // no-cache: always check with the server, so new and old files are never mixed.
    const fresh = fetch(ev.request, { cache: 'no-cache' }).then(res => {
      if (res.ok) cache.put(ev.request, res.clone());
      return res;
    });
    const saved = await cache.match(ev.request, { ignoreSearch: true });
    if (!saved) return fresh;
    // On a stalled connection, open the saved copy instead of a blank page.
    const slow = new Promise(resolve => setTimeout(() => resolve(saved), 3000));
    return Promise.race([fresh, slow]).catch(() => saved);
  })());
});
