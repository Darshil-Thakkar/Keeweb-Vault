// =============================================================
// KeeWeb Service Worker — Security-Hardened for Password Manager
// =============================================================
// RULE: Cache ONLY the app shell and static assets.
//       NEVER cache API responses, auth tokens, or vault data.
// =============================================================

const CACHE_NAME = 'keeweb-shell-v4';

// Only pre-cache the absolute minimum needed to render the app shell.
// Vite-hashed JS/CSS bundles are cached on first use (runtime caching).
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/weblogo.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/vault.svg',
  '/theme.svg',
  '/folder.svg'
];

// Paths that must NEVER be intercepted or cached by the service worker.
const NEVER_CACHE_PREFIXES = ['/api/', '/socket.io/'];

// ---------------------------------------------------------------
// Install: Pre-cache the app shell
// ---------------------------------------------------------------
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL);
    })
  );
  // Activate immediately without waiting for existing clients to close
  self.skipWaiting();
});

// ---------------------------------------------------------------
// Activate: Clean up old caches from previous versions
// ---------------------------------------------------------------
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      )
    )
  );
  // Take control of all open clients immediately
  self.clients.claim();
});

// ---------------------------------------------------------------
// Fetch: Route requests through appropriate caching strategies
// ---------------------------------------------------------------
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // SECURITY: Never intercept API calls, WebSocket upgrades, or auth routes.
  // Let the browser handle these directly so tokens, vault data, and
  // session cookies are never written to the Cache API.
  if (NEVER_CACHE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    return;
  }

  // SECURITY: Only cache GET requests from our own origin.
  // POST/PUT/PATCH/DELETE must never be cached.
  // Cross-origin requests (CDN fonts, analytics) are excluded.
  if (event.request.method !== 'GET' || url.origin !== location.origin) {
    return;
  }

  // --- Navigation requests (HTML pages) ---
  // Strategy: Stale-While-Revalidate (industry standard for SPA shells).
  //
  // 1. Serve the cached index.html INSTANTLY — the user sees the app shell
  //    on the very first frame, even on rapid refreshes, with zero network wait.
  // 2. Simultaneously fetch the latest index.html from the network in the
  //    background and update the cache for the NEXT visit.
  //
  // This is how Twitter/X, Gmail, and every major PWA achieve the
  // "page was already there" feeling on rapid refreshes.
  //
  // SECURITY NOTE: index.html is a static shell with no sensitive data.
  //   All actual data (passwords, vault, user info) comes from /api/ routes
  //   which are never cached (see NEVER_CACHE_PREFIXES above).
  if (event.request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match('/index.html');

        // Fire the network request in the background regardless
        const networkFetch = fetch(event.request).then((response) => {
          if (response.ok && response.type === 'basic') {
            cache.put('/index.html', response.clone());
          }
          return response;
        }).catch(() => null); // Swallow network errors — cache covers offline

        // Serve cache instantly if available; otherwise wait for network
        return cached || networkFetch;
      })
    );
    return;
  }

  // --- SVG assets ---
  // Strategy: Cache-first (SVGs don't change between deploys)
  if (url.pathname.endsWith('.svg')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // --- Hashed static assets (JS, CSS from Vite build) ---
  // Strategy: Cache-first. Vite adds content hashes to filenames,
  // so each new deploy produces unique URLs — stale cache is impossible.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      }).catch((error) => {
        // Fallback for offline or stopped dev server
        console.warn('Service Worker fetch failed (offline or server down):', event.request.url);
        return new Response('Network error or offline', { status: 503, statusText: 'Service Unavailable' });
      });
    })
  );
});

// ---------------------------------------------------------------
// Message handler: Allow the app to trigger skipWaiting from the UI
// so users can accept a new version via a "Update available" toast.
// ---------------------------------------------------------------
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});