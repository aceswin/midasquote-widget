// MidasQuote Pro service worker.
// 1) Exists so phones offer "Add to Home Screen" / "Install" properly.
//    It doesn't cache anything or change how pages load.
// 2) Dec 15: shows appointment reminders sent by MidasQuote ("push"), and
//    opens the schedule in Pro when one is tapped.
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; }
  catch (e) { d = { title: 'MidasQuote Pro', body: event.data ? event.data.text() : '' }; }
  const title = String(d.title || 'MidasQuote Pro').slice(0, 120);
  event.waitUntil(self.registration.showNotification(title, {
    body: String(d.body || '').slice(0, 240),
    tag: d.tag || undefined,
    renotify: !!d.tag,
    icon: '/icons/favicon.png',
    badge: '/icons/favicon.png',
    data: { url: d.url || '/pro.html' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let url = (event.notification.data && event.notification.data.url) || '/pro.html';
  // Only ever open our own pages.
  try { const u = new URL(url, self.location.origin); url = u.origin === self.location.origin ? u.href : '/pro.html'; } catch (e) { url = '/pro.html'; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (/\/pro(\.html)?$/.test(new URL(w.url).pathname)) {
        try { await w.focus(); w.postMessage({ mq: 'open-schedule' }); return; } catch (e) {}
      }
    }
    return self.clients.openWindow(url);
  })());
});