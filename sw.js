// Crawlmates service worker: always tries the network first (so updates show up straight away)
// and falls back to the last saved copy when offline.
const CACHE = 'crawlmates-v2';
const FILES = ['./', './index.html', './config.js', './peerjs.min.js', './manifest.webmanifest', './icon-192.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // Save each file on its own. One missing file (a renamed icon, say) must not cancel the
    // whole install and leave the game with no offline copy.
    const failed = [];
    await Promise.all(FILES.map(async f => {
      try { await c.add(new Request(f, { cache: 'reload' })); }
      catch (err) { failed.push(f); }
    }));
    if (failed.length) console.warn('crawlmates: could not save for offline use:', failed.join(', '));
  })());
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  // drop the caches of older versions of the game
  for (const k of await caches.keys()) if (k.startsWith('crawlmates-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)).catch(() => {}); }
    return res;
  }).catch(async () => {
    const saved = await caches.match(r);
    if (saved) return saved;
    // Only a page request may fall back to the game's page. A script or data file must fail
    // as itself, or the game would get HTML where it expects JavaScript.
    if (r.mode === 'navigate') {
      const page = await caches.match('./index.html');
      if (page) return page;
    }
    return Response.error();
  }));
});
