/**
 * PRISMA SLICE — Offline-First Service Worker (v1.5.2)
 * Precaches application shell, manifest, icons, local stylesheets, scripts, and
 * Vite-bundled chunks so PRISMA SLICE runs 100% offline on mobile and desktop.
 */

const CACHE_NAME = 'turgut-prisma-slice-v1.5.2';
const FONT_CACHE_NAME = 'turgut-prisma-fonts-v1';

const CORE_PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

function isViteInternalRequest(url) {
  return (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/node_modules/.vite/') ||
    url.searchParams.has('t') ||
    url.searchParams.has('import') ||
    url.searchParams.has('direct')
  );
}

function isMimeValidForRequest(request, url, res) {
  if (!res || !res.ok || res.type !== 'basic') return false;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (request.destination === 'style' || url.pathname.endsWith('.css')) {
    return contentType.includes('text/css');
  }
  if (
    request.destination === 'script' ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.mjs')
  ) {
    return contentType.includes('javascript');
  }
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([CACHE_NAME, FONT_CACHE_NAME]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => (validCaches.has(key) ? null : caches.delete(key)))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // External Google Fonts: Cache-first with silent offline fallback
  if (
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com'
  ) {
    event.respondWith(
      caches.open(FONT_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const res = await fetch(request);
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(request, res.clone());
          }
          return res;
        } catch {
          return new Response('', { status: 204, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // Only handle same-origin requests beyond font CDNs
  if (url.origin !== self.location.origin) return;

  // Never intercept Vite HMR or internal dev-server transforms
  if (isViteInternalRequest(url)) return;

  // HTML Navigation: Network-first with cached app-shell fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copyIndex = res.clone();
            const copyRoot = res.clone();
            caches.open(CACHE_NAME).then((cache) =>
              Promise.all([cache.put('/index.html', copyIndex), cache.put('/', copyRoot)])
            );
          }
          return res;
        })
        .catch(async () => {
          const cachedIndex = await caches.match('/index.html');
          if (cachedIndex) return cachedIndex;
          const cachedRoot = await caches.match('/');
          return cachedRoot || Response.error();
        })
    );
    return;
  }

  // Immutable hashed bundles (/assets/*) and binary icons: cache-first with background refresh
  // Mutable dev/unhashed JS/CSS/JSON: network-first with offline cache fallback
  const isImmutableAsset =
    url.pathname.startsWith('/assets/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg');

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: false });

      if (isImmutableAsset && cached && isMimeValidForRequest(request, url, cached)) {
        fetch(request)
          .then((res) => {
            if (isMimeValidForRequest(request, url, res)) {
              cache.put(request, res.clone());
            }
          })
          .catch(() => {});
        return cached;
      }

      try {
        const res = await fetch(request);
        if (isMimeValidForRequest(request, url, res)) {
          cache.put(request, res.clone());
        }
        return res;
      } catch {
        if (cached) return cached;
        return Response.error();
      }
    })
  );
});
