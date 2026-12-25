const CACHE_NAME = 'rim-reaper-nz-web-v3.10.0';
const TILE_CACHE_NAME = 'rim-reaper-nz-tiles-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './admin.html',
  './remote.html',
  './sniper.html',
  './guide.html',
  './codebynikko.html',
  './logo.jpg',
  './codebynikko-logo.jpg',
  './manifest.json',
  './css/leaflet.css',
  './css/shadcn-zinc.css',
  './css/styles.css',
  './css/concept3-cockpit.css',
  './js/icons.js',
  './js/leaflet.min.js',
  './js/qrcode.min.js',
  './js/nz-councils.js',
  './js/road-routes.js',
  './js/db.js',
  './js/pin-sync.js',
  './js/audio-radar.js',
  './js/geo-lane.js',
  './js/ui-core.js',
  './js/maps.js',
  './js/live-feeds.js',
  './js/drive.js',
  './js/log.js',
  './js/report.js',
  './js/app.js'
];

const OFFLINE_TILE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" fill="#060a10"/>
  <path d="M0 64h256M0 128h256M0 192h256M64 0v256M128 0v256M192 0v256" stroke="#0d1b2a" stroke-width="1"/>
  <rect width="256" height="256" fill="none" stroke="#13263b" stroke-width="1.5"/>
  <text x="128" y="132" text-anchor="middle" fill="#1e3a56" font-family="monospace" font-size="10">OFFLINE VECTOR GRID</text>
</svg>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== TILE_CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Cache Google Maps / Waze, OpenStreetMap & LINZ raster tiles for offline rural replay
  if (
    url.hostname.includes('google.com') ||
    url.hostname.includes('googleusercontent.com') ||
    url.hostname.includes('tile.openstreetmap.org') ||
    url.hostname.includes('basemaps.linz.govt.nz') ||
    url.hostname.includes('basemaps.cartocdn.com')
  ) {
    event.respondWith(
      caches.open(TILE_CACHE_NAME).then((cache) =>
        cache.match(event.request).then((cached) => {
          const networkFetch = fetch(event.request)
            .then((response) => {
              if (response && (response.status === 200 || response.type === 'opaque')) {
                cache.put(event.request, response.clone());
              }
              return response;
            })
            .catch(() => {
              if (cached) return cached;
              return new Response(OFFLINE_TILE_SVG, {
                status: 200,
                headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }
              });
            });
          return cached || networkFetch;
        })
      )
    );
    return;
  }

  // Network-first with offline cache fallback (restrict writes to same-origin assets only)
  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (
          networkResponse &&
          networkResponse.status === 200 &&
          event.request.method === 'GET' &&
          url.origin === self.location.origin
        ) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return networkResponse;
      })
      .catch(() =>
        caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html', { ignoreSearch: true });
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        })
      )
  );
});
