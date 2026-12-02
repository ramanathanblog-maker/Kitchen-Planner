// App-shell caching only — no data caching. Bump CACHE_NAME whenever a shell
// asset changes so installed PWAs pick up the new version.
const CACHE_NAME = 'kp-app-shell-2026-12-c'; // -c: new app icon in the manifest
const APP_SHELL = [
  '/theme.css',
  '/alpine.min.js',
  '/manifest.webmanifest',
  '/fonts/fraunces.woff2',
  '/fonts/fraunces-italic.woff2',
  '/fonts/hanken-grotesk.woff2',
  '/fonts/noto-serif-tamil.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

// Shell assets: cache-first (theme.css is requested with a ?v= query, matched
// on pathname). Everything else goes to the network untouched.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !APP_SHELL.includes(url.pathname)) return;
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(url.pathname).then(
        (cached) =>
          cached ||
          fetch(event.request).then((res) => {
            if (res.ok) cache.put(url.pathname, res.clone());
            return res;
          })
      )
    )
  );
});
