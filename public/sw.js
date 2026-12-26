const MODEL_CACHE = 'kinetic3d-models-v1';
const SHELL_CACHE = 'kinetic3d-shell-v3';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(SHELL_CACHE));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== MODEL_CACHE && key !== SHELL_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept cross-origin requests (Google OAuth, Drive API, Sheets API)
  if (url.origin !== self.location.origin) return;

  // Cache-first for heavy 3D anatomy GLBs & Draco WASM decoders for instant gym launches
  const isModelAsset =
    url.pathname.endsWith('.glb') ||
    url.pathname.endsWith('.wasm') ||
    url.pathname.includes('/draco/');

  if (isModelAsset) {
    event.respondWith(
      caches.open(MODEL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const fresh = await fetch(request);
        if (fresh.ok) cache.put(request, fresh.clone());
        return fresh;
      })
    );
    return;
  }

  // Network-first with cache fallback for the app shell (HTML, JS, CSS, icons)
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      try {
        const fresh = await fetch(request);
        if (fresh.ok) cache.put(request, fresh.clone());
        return fresh;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        throw new Error('Offline and resource not cached');
      }
    })
  );
});
