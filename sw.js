// Lightweight Service Worker for offline shell caching & INSTANT background Web Push
const CACHE = 'stalendar-v37';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './badge-96.png',
  './favicon.png',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Stale-While-Revalidate: open INSTANTLY from cache (works offline too),
// then refresh the cached file silently in the background.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method !== 'GET') return;

  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request);
      const networkPromise = fetch(e.request)
        .then((res) => {
          if (res && res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => null);

      if (cached) {
        e.waitUntil(networkPromise);
        return cached;
      }
      const netRes = await networkPromise;
      return netRes || (await cache.match('./index.html'));
    })
  );
});

// Real Web Push listener: wakes the phone even when the app is completely closed!
self.addEventListener('push', (e) => {
  let data = { title: 'اطلاعیه Stalendar ⭐', body: 'پیام جدید در تقویم', url: './' };
  try {
    if (e.data) data = { ...data, ...e.data.json() };
  } catch (_) {
    if (e.data) data.body = e.data.text();
  }
  e.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: './icon-192.png',
      badge: './badge-96.png',
      data: { url: data.url || './' },
      tag: data.tag || 'stalendar-push',
      requireInteraction: Boolean(data.requireInteraction),
      silent: Boolean(data.silent),
      renotify: !data.silent,
    })
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const targetUrl = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
