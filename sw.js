/**
 * FORGE IDE — Service Worker
 * Strategy:
 *  - Same-origin (localhost) requests → ALWAYS network-first, never cache.
 *    Flask MUST serve them so it can inject COOP/COEP headers required by WebContainer.
 *  - CDN assets (pyodide, xterm, codemirror…) → cache-first for offline use.
 */

const CACHE = 'forge-ide-v2';

// CDN origins we want to cache for offline use
const CDN_ORIGINS = [
    'cdn.jsdelivr.net',
    'cdnjs.cloudflare.com',
    'fonts.googleapis.com',
    'fonts.gstatic.com',
];

self.addEventListener('install', event => {
    // Pre-cache only the app shell files
    event.waitUntil(
        caches.open(CACHE).then(cache =>
            cache.addAll(['./index.html', './styles.css', './app.js', './manifest.json'])
        ).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);

    // ── Same-origin (localhost) → always go to network ──────────────
    // This ensures Flask's COOP/COEP headers are always present.
    // Without them WebContainer cannot boot.
    if (url.origin === self.location.origin) {
        event.respondWith(
            fetch(event.request).catch(() =>
                caches.match(event.request) // fallback to cache only if offline
            )
        );
        return;
    }

    // ── CDN assets → cache-first ─────────────────────────────────────
    const isCDN = CDN_ORIGINS.some(o => url.hostname.includes(o));
    if (isCDN) {
        event.respondWith(
            caches.match(event.request).then(cached => {
                if (cached) return cached;
                return fetch(event.request).then(response => {
                    if (!response || response.status !== 200 || response.type === 'opaque') {
                        return response;
                    }
                    // Only clone & cache successful CDN responses
                    caches.open(CACHE).then(cache => {
                        try { cache.put(event.request, response.clone()); } catch (_) {}
                    });
                    return response;
                });
            })
        );
        return;
    }

    // ── Everything else → network only ───────────────────────────────
});
