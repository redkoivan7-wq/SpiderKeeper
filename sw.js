const PREFIX = 'spiderkeeper-stage006-';
const CACHE = PREFIX + '3';
const url = path => new URL(path, self.registration.scope).href;
const entry = url('./');
const shell = [
  'routine.js', 'assets/onest.css', 'assets/latin.woff2', 'assets/cyrillic.woff2', 'assets/tropical.webp',
  'dashboard.css', 'dashboard.js', 'appearance.js', 'index.html', 'styles.css', 'collection.css', 'model.js', 'strings.js', 'collection.js', 'push.js',
  'media.js', 'terraria.js', 'feed.js', 'analytics.js', 'care.js', 'app.js', 'ui.js', 'storage.js', 'catalog.js', 'game.js', 'pwa.js',
  'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'
].map(url);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(
    shell.map(asset => new Request(asset, { cache: 'reload' }))
  )));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => (key.startsWith(PREFIX) || /^spiderkeeper-stage00[2345]-/.test(key)) && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting());
});

// Resolve personal details on the device, even when the PWA is closed.
function reminderNames({ date, time, rules }) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('spiderkeeper');
    request.onerror = request.onblocked = () => reject();
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => {
      const db = request.result;
      try {
        const get = db.transaction('journal').objectStore('journal').get('data');
        get.onerror = () => reject();
        get.onsuccess = () => {
          try {
            const { reminders, pets } = get.result;
            resolve(reminders.filter(row => row.time === time && !row.done &&
              rules.includes(row.date + '/' + (row.repeat?.every ?? '')) &&
              (!row.repeat?.until || row.repeat.until >= date) && !row.repeat?.completed.includes(date))
              .map(row => [row.title, pets.find(pet => pet.id === row.petId)?.name].filter(Boolean).join(' · ')));
          } catch { reject(); }
        };
      } catch { reject(); }
      finally { db.close(); }
    };
  });
}

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let message;
    try { message = event.data?.json(); } catch { /* Show a generic notification. */ }
    const { date, time, test } = message || {};
    const names = test ? [] : await reminderNames(message || {}).catch(() => []);
    const title = test ? 'SpiderKeeper · Проверка' : 'SpiderKeeper · ' + (time || 'Уход');
    const body = test ? 'Уведомления подключены.' : names.join('\n').slice(0, 220) || 'Проверьте план ухода в приложении.';
    await self.registration.showNotification(title, {
      body, icon: url('icons/icon-192.png'), tag: test ? 'sk-test' : 'sk-' + date + time,
      data: { route: test ? 'settings' : /^\d{4}-\d{2}-\d{2}$/.test(date) ? 'care//' + date : 'care' }
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const route = event.notification.data?.route || 'care';
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(win => win.url.startsWith(entry));
    if (!client) return self.clients.openWindow(entry + '#' + route);
    await client.focus();
    client.postMessage({ type: 'OPEN_REMINDER', route });
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(entry)) return;
  const target = new URL(request.url);
  const index = url('index.html');
  if (request.mode === 'navigate' && (target.pathname === new URL(entry).pathname ||
      target.pathname === new URL(index).pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(index)) || fetch(request)));
  } else if (shell.includes(request.url)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(request)) || fetch(request)));
  }
});
