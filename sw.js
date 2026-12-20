/* Garde une copie du site pour l'ouvrir sans réseau. Ne contient que du code public et le contenu chiffré. */
const CACHE = 'kb-95c1a7411ef1';
const ASSETS = ["./","app.css?v=95c1a7411ef1","qr.js?v=95c1a7411ef1","vault.js?v=95c1a7411ef1","app.js?v=95c1a7411ef1","content.enc","manifest.webmanifest","icon-192.png"];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match(e.request, { ignoreSearch: true })).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : Response.error())))
  );
});
