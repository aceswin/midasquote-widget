// MidasQuote Pro service worker.
// 1) Exists so phones offer "Add to Home Screen" / "Install" properly.
//    It doesn't cache anything and doesn't touch page loads at all.
// 2) Dec 15: shows appointment reminders sent by MidasQuote ("push"), and
//    opens the schedule in Pro when one is tapped.
// 3) Dec 17: "Remind me again" — buttons on the notification (Android shows
//    them; iPhone doesn't), and tapping one opens Pro's full snooze list.
const MQ_API = 'https://api.midasquote.com';
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// No "fetch" handler on purpose (Dec 24): page loads go straight to the
// internet, never through this file. On iPhones a pass-through handler could
// leave Pro opening to a blank white screen.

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
    data: { url: d.url || '/pro.html', shop: d.shop || '', snooze: !!d.snooze, title, body: String(d.body || '').slice(0, 240), tag: d.tag || '' },
    actions: d.snooze ? [{ action: 's15', title: 'Remind me in 15 min' }, { action: 's60', title: 'In 1 hour' }] : []
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const nd = event.notification.data || {};
  // A snooze button: ask MidasQuote to send this one again, no window needed.
  if (event.action === 's15' || event.action === 's60') {
    event.waitUntil((async () => {
      const sub = await self.registration.pushManager.getSubscription();
      if (!sub || !nd.shop) return;
      await fetch(MQ_API + '/push-snooze', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopToken: nd.shop, endpoint: sub.endpoint, mins: event.action === 's15' ? 15 : 60, title: nd.title, body: nd.body, tag: nd.tag }) }).catch(() => {});
    })());
    return;
  }
  let url = nd.url || '/pro.html';
  // Tapping a reminder: Pro opens the schedule and offers "Remind me again in…".
  if (nd.snooze) { try { const u = new URL(url, self.location.origin); u.searchParams.set('nt', JSON.stringify({ t: nd.title, b: nd.body, g: nd.tag })); url = u.href; } catch (e) {} }
  // Only ever open our own pages.
  try { const u = new URL(url, self.location.origin); url = u.origin === self.location.origin ? u.href : '/pro.html'; } catch (e) { url = '/pro.html'; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Dec 25: a Timebook reminder opens the person's own Timebook, never Pro.
    const forPro = /\/pro(\.html)?$/.test(new URL(url).pathname);
    for (const w of forPro ? wins : []) {
      if (/\/pro(\.html)?$/.test(new URL(w.url).pathname)) {
        try { await w.focus(); w.postMessage({ mq: 'open-schedule', nt: nd.snooze ? { t: nd.title, b: nd.body, g: nd.tag } : null }); return; } catch (e) {}
      }
    }
    return self.clients.openWindow(url);
  })());
});