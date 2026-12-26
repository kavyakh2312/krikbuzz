// Offline shell and wicket alerts. Live data is never served from here while online.
const CACHE = 'krikbuzz-v1';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const res = await fetch('/', { cache: 'no-cache' });
    const html = await res.clone().text();
    await cache.put('/', res);
    // The first visit loads before this worker exists, so fetch what the page uses.
    const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    await Promise.all(assets.map((a) => cache.add(a).catch(() => {})));
    for (const css of assets.filter((a) => a.endsWith('.css'))) {
      const text = await (await cache.match(css)).text();
      const fonts = [...text.matchAll(/url\(([^)]+latin-wght[^)]+)\)/g)].map((m) => m[1].replace(/['"]/g, ''));
      await Promise.all(fonts.map((f) => cache.add(f).catch(() => {})));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(request);
        if (res.ok) (await caches.open(CACHE)).put('/', res.clone());
        return res;
      } catch {
        return (await caches.match('/')) ?? Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const hit = await caches.match(request);
    if (hit && url.pathname.startsWith('/assets/')) return hit; // file names carry a content hash
    try {
      const res = await fetch(request);
      if (res.ok) (await caches.open(CACHE)).put(request, res.clone());
      return res;
    } catch {
      return hit ?? Response.error();
    }
  })());
});

self.addEventListener('push', (event) => {
  const d = event.data.json();
  event.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: '/icon-192.png', tag: 'wicket', renotify: true, data: { url: d.url } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window' });
    const tab = tabs.find((t) => t.url.includes(event.notification.data.url));
    return tab ? tab.focus() : self.clients.openWindow(event.notification.data.url);
  })());
});
