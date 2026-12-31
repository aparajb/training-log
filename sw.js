// Bump VERSION whenever you change index.html so phones pick up the new copy.
const VERSION = 'traininglog-v8';
// Small status cache the page writes for push notifications; survives version bumps.
const STATUS = 'tl-status';
const FILES = ['./', './index.html', './manifest.webmanifest', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== STATUS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first (so plan updates show up), falling back to the cache when offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});

// Push reminders. Payloads are encrypted by the Worker and carry only { app, kind, reminder, title?, body? }.
// iOS revokes subscriptions that receive pushes without a visible notification, so always show one.
self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) {}
  const title = data.title || (data.kind === 'test' ? 'Reminders are working' : 'Training Log');
  const body = data.body || (data.kind === 'test' ? 'Test push received.' : 'Time for today\'s session.');
  e.waitUntil(self.registration.showNotification(title, { body, tag: 'reminder', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: './' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => new URL(c.url).pathname.startsWith(new URL(self.registration.scope).pathname));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
