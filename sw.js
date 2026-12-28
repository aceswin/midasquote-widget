// MidasQuote Pro service worker.
// 1) Exists so phones offer "Add to Home Screen" / "Install" properly.
//    It doesn't cache anything and doesn't touch page loads at all.
// 2) Dec 15: shows appointment reminders sent by MidasQuote ("push"), and
//    opens the schedule in Pro when one is tapped.
// 3) Dec 17: "Remind me again" — buttons on the notification (Android shows
//    them; iPhone doesn't), and tapping one opens Pro's full snooze list.
// 4) Dec 27: Timebook's "put in your hours" reminder snoozes too, and every
//    notification puts a red dot on the app icon until the app is opened.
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
  // 🔴 a dot on the app icon until it's opened (Dec 27) — phones that support app badges
  // phones only (Dec 28, Jordan: on a computer's taskbar it's a plain grey dot that "looks cheap", and it can't be made red)
  try { if (self.navigator.setAppBadge && /Android|iPhone|iPad|iPod|Mobile/i.test(self.navigator.userAgent || '')) self.navigator.setAppBadge(); } catch (e) {}
  // 🔊 if MidasQuote is open on screen, let it play a fun sound (💰 new quote, 🎉 proposal accepted) — Dec 27
  if (d.snd && /^[a-z]{2,12}$/.test(d.snd)) { try { self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.forEach(c => { try { c.postMessage({ mq: 'push', snd: d.snd, tag: d.tag || '', title: String(d.title || '').slice(0, 120) }); } catch (e) {} })); } catch (e) {} }
  event.waitUntil(self.registration.showNotification(title, {
    body: String(d.body || '').slice(0, 240),
    tag: d.tag || undefined,
    renotify: !!d.tag,
    // Dec 27 (Jordan: "it showed then vanished… be better that all these hold"): stays up until it's tapped or closed
    requireInteraction: true,
    icon: '/icons/favicon.png',
    badge: '/icons/favicon.png',
    data: { url: d.url || '/pro.html', shop: d.shop || '', snooze: !!d.snooze, title, body: String(d.body || '').slice(0, 240), tag: d.tag || '', tbDay: d.tbDay || '', tbJob: d.tbJob || '' },
    // ⏱️ "still on this job?" (Dec 27) gets its own two buttons on Android
    actions: d.tbJob ? [{ action: 's30', title: 'Still on it · ask in 30 min' }, { action: 'stop', title: 'I stopped' }] : d.snooze ? [{ action: 's15', title: 'Remind me in 15 min' }, { action: 's60', title: 'In 1 hour' }] : []
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const nd = event.notification.data || {};
  // A snooze button: ask MidasQuote to send this one again, no window needed.
  if (event.action === 's15' || event.action === 's30' || event.action === 's60') {
    event.waitUntil((async () => {
      const sub = await self.registration.pushManager.getSubscription();
      if (!sub || !nd.shop) return;
      await fetch(MQ_API + '/push-snooze', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopToken: nd.shop, endpoint: sub.endpoint, mins: event.action === 's15' ? 15 : event.action === 's30' ? 30 : 60, title: nd.title, body: nd.body, tag: nd.tag, url: nd.url, tbDay: nd.tbDay, tbJob: nd.tbJob || undefined }) }).catch(() => {});
    })());
    return;
  }
  let url = nd.url || '/pro.html';
  // Tapping a reminder: Pro opens the schedule and offers "Remind me again in…".
  if (nd.snooze) { try { const u = new URL(url, self.location.origin); u.searchParams.set('nt', JSON.stringify({ t: nd.title, b: nd.body, g: nd.tag, d: nd.tbDay || undefined, s: nd.shop || undefined, j: nd.tbJob || undefined })); if (event.action === 'stop') u.searchParams.set('still', 'stop'); url = u.href; } catch (e) {} }
  // Only ever open our own pages.
  try { const u = new URL(url, self.location.origin); url = u.origin === self.location.origin ? u.href : '/pro.html'; } catch (e) { url = '/pro.html'; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Dec 25: a Timebook reminder opens the person's own Timebook, never Pro.
    const forPro = /\/pro(\.html)?$/.test(new URL(url).pathname);
    for (const w of forPro ? wins : []) {
      if (/\/pro(\.html)?$/.test(new URL(w.url).pathname)) {
        const sec = new URL(url).searchParams.get('open') || 'schedule';
        try { await w.focus(); w.postMessage(sec === 'schedule' ? { mq: 'open-schedule', nt: nd.snooze ? { t: nd.title, b: nd.body, g: nd.tag } : null } : { mq: 'open', sec: sec === 'timebook' ? 'time' : sec }); return; } catch (e) {}
      }
    }
    return self.clients.openWindow(url);
  })());
});