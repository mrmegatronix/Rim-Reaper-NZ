// Root Service Worker Tombstone — migrates legacy root PWA installs to /web/
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key.startsWith('rim-reaper-nz-v') && key !== 'rim-reaper-nz-tiles-v1') {
              return caches.delete(key);
            }
            return null;
          })
        )
      )
      .then(() => self.registration.unregister())
      .then(() => self.clients.claim())
  );
});
