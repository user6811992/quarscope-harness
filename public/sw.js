const CACHE = 'quarscope-harness-v43';
const PRECACHE = [
  '/', '/style.css', '/app.js', '/manifest.json',
  '/icon.svg', '/icon-192.png', '/icon-512.png',
  '/vendor/preact.mjs', '/vendor/hooks.mjs', '/vendor/htm.mjs', '/vendor/tailwind.js',
  '/vendor/katex.min.css', '/vendor/katex.min.js', '/vendor/mermaid.min.js',
  '/vendor/fonts/KaTeX_AMS-Regular.woff2',
  '/vendor/fonts/KaTeX_Caligraphic-Bold.woff2',
  '/vendor/fonts/KaTeX_Caligraphic-Regular.woff2',
  '/vendor/fonts/KaTeX_Fraktur-Bold.woff2',
  '/vendor/fonts/KaTeX_Fraktur-Regular.woff2',
  '/vendor/fonts/KaTeX_Main-Bold.woff2',
  '/vendor/fonts/KaTeX_Main-BoldItalic.woff2',
  '/vendor/fonts/KaTeX_Main-Italic.woff2',
  '/vendor/fonts/KaTeX_Main-Regular.woff2',
  '/vendor/fonts/KaTeX_Math-BoldItalic.woff2',
  '/vendor/fonts/KaTeX_Math-Italic.woff2',
  '/vendor/fonts/KaTeX_SansSerif-Bold.woff2',
  '/vendor/fonts/KaTeX_SansSerif-Italic.woff2',
  '/vendor/fonts/KaTeX_SansSerif-Regular.woff2',
  '/vendor/fonts/KaTeX_Script-Regular.woff2',
  '/vendor/fonts/KaTeX_Size1-Regular.woff2',
  '/vendor/fonts/KaTeX_Size2-Regular.woff2',
  '/vendor/fonts/KaTeX_Size3-Regular.woff2',
  '/vendor/fonts/KaTeX_Size4-Regular.woff2',
  '/vendor/fonts/KaTeX_Typewriter-Regular.woff2',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  // Bypass the HTTP cache so a version bump cannot precache a stale asset.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(PRECACHE.map((u) => fetch(u, { cache: 'reload' }).then((r) => {
    if (r && r.ok) return c.put(u, r);
  }).catch(() => {})))).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  // Never intercept API / protocol calls: always network, never cached.
  if (url.pathname.startsWith('/api/') || url.pathname === '/mcp' || url.pathname.startsWith('/mcp/')) return;

  const isNavigation = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  if (isNavigation) {
    // Network-first for pages so a new build is picked up immediately; fall back
    // to cache only when offline.
    e.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(req).then((hit) => hit || caches.match('/')))
    );
    return;
  }

  // Static assets: network-first so a new build wins immediately; the cache is
  // the offline fallback. Cache-first kept stale CSS alive across version bumps.
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req))
  );
});
