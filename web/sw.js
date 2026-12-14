/* global PAGES, VERSION */
// The build supplies fixed same-origin paths and a hash of the release.
const cacheName = 'bib-site-' + VERSION;
const requestFor = path => new Request(path, {
  cache: 'no-store', credentials: 'omit', mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
});

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(PAGES.map(requestFor));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('bib-site-') && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function visit(path) {
  const cache = await caches.open(cacheName);
  let response;
  try {
    response = await fetch(requestFor(path));
  } catch {
    return await cache.match(path) ?? Response.error();
  }
  // Never fall back on an HTTP error, a bad list or a failed cache write.
  if (path === '/keys.json') {
    await cache.delete(path);
    if (response.ok) await cache.put(path, response.clone());
  }
  return response;
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search) return;
  if (PAGES.includes(url.pathname)) event.respondWith(visit(url.pathname));
});
