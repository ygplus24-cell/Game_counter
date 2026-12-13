const CACHE_NAME = 'pz-game-counter-v24';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './core.js',
  './db.js',
  './erp.js',
  './app.js',
  './manifest.json',
  './alarm.wav',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './screenshot-mobile.png',
  './screenshot-wide.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Cross-origin requests (e.g., Firestore ERP) go straight to network
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(req, { ignoreSearch: url.pathname.endsWith('index.html') || url.pathname === '/' }).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkFetch);
          return cached;
        }

        return networkFetch.then((res) => {
          if (res) return res;
          return cache.match('./index.html');
        });
      });
    })
  );
});
