// Offline mode. The network always goes first, so a new version of the site is never hidden by the cache.
const CACHE = 'wordberry-1';
const FILES = ['./', 'style.css', 'i18n.js', 'core.js', 'firebase-config.js', 'study.js', 'games.js', 'stats.js', 'share.js', 'story.js', 'sync.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

const keep = async (request, response) => {
  if (response.ok) await (await caches.open(CACHE)).put(request, response.clone()).catch(() => {}); // a full disk must not break the page
  return response;
};

self.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET') return;
  if (url.origin === location.origin) {
    e.respondWith(fetch(request).then((r) => keep(request, r)).catch(async () => (await caches.match(request, { ignoreSearch: true })) || Response.error()));
  } else if (/^(fonts\.(googleapis|gstatic)\.com|upload\.wikimedia\.org|images\.pexels\.com)$/.test(url.hostname) && !request.headers.has('range')) {
    // shortcut: photos are never evicted, add a limit if someone collects thousands of words
    e.respondWith(caches.match(request).then((hit) => hit || fetch(request.url, { mode: 'cors', credentials: 'omit' }).then((r) => keep(request, r)).catch(() => fetch(request))));
  }
});
