/// <reference lib="webworker" />
//! Velo Web service worker: versioned precache of the app shell and velocore.wasm,
//! an offline navigation fallback, and the skip-waiting handshake the update banner
//! in `src/pwa.ts` drives.
//!
//! Compiled as a module worker (register with `{ type: 'module' }`) and served at
//! the site root, `/sw.js`, so its scope covers the whole app. Bump
//! `CACHE_VERSION` whenever the shell or the precache list changes: the new worker
//! then installs beside the old one, reports its version, and waits for the page to
//! call `skipWaiting` (the update banner), after which old caches are deleted.

export { };

declare const self: ServiceWorkerGlobalScope;

const CACHE_PREFIX = 'velo-web';
const CACHE_VERSION = 'v1';
const SHELL_CACHE = `${CACHE_PREFIX}-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}-runtime-${CACHE_VERSION}`;

/** Shell entries precached at install; an offline shell needs all of them. */
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest'];
/** The terminal core; large, so install never fails when it is missing (fresh checkout). */
const WASM_URL = '/velocore.wasm';

const STATIC_EXTENSIONS: readonly string[] = [
  '.js',
  '.mjs',
  '.css',
  '.map',
  '.json',
  '.webmanifest',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.wasm',
];

// Messages shared with src/pwa.ts. The page and the worker are separate bundles, so
// the strings are duplicated there on purpose; keep both sides in sync.
interface VersionMessage {
  type: 'VELO_VERSION';
  version: string;
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(cleanup());
});

self.addEventListener('fetch', (event) => {
  const response = route(event.request);
  if (response) event.respondWith(response);
});

self.addEventListener('message', (event) => {
  const type = (event.data as { type?: unknown } | null)?.type;
  if (type === 'VELO_GET_VERSION') {
    reply(event, { type: 'VELO_VERSION', version: CACHE_VERSION });
  } else if (type === 'VELO_SKIP_WAITING') {
    void self.skipWaiting();
  }
});

async function precache(): Promise<void> {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all([...SHELL_URLS.map((url) => cacheEntry(cache, url)), cacheEntry(cache, WASM_URL)]);
}

/** Cache one URL, tolerating entries that do not exist in this build. */
async function cacheEntry(cache: Cache, url: string): Promise<void> {
  try {
    const response = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' }));
    if (response.ok) await cache.put(url, response);
  } catch {
    // A missing entry (for example velocore.wasm in a source checkout) must not
    // block the install: the shell still works and the next request refills it.
  }
}

async function cleanup(): Promise<void> {
  const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith(`${CACHE_PREFIX}-`) && !keep.has(key))
      .map((key) => caches.delete(key)),
  );
  await self.clients.claim();
}

function route(request: Request): Promise<Response> | null {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  // Rex control/data traffic stays on the network; it must never be served stale.
  if (url.pathname.startsWith('/api/')) return null;
  if (request.mode === 'navigate') return navigation(request);
  if (url.pathname === WASM_URL) return wasm(request);
  if (isStaticAsset(url.pathname)) return staleWhileRevalidate(request, RUNTIME_CACHE);
  return null;
}

/** Network first so the shell updates on every visit; the precached shell covers offline. */
async function navigation(request: Request): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  const pathname = new URL(request.url).pathname;
  try {
    const response = await fetch(request);
    if (response.ok) {
      // Only the app shell document replaces the cached shell; a deep link keeps its response.
      if (pathname === '/' || pathname === '/index.html') {
        const copy = response.clone();
        void cache.put('/index.html', copy).catch(() => undefined);
      }
      return response;
    }
  } catch {
    // Offline: fall through to the precached shell.
  }
  return (await cache.match('/index.html')) ?? (await cache.match('/')) ?? Response.error();
}

/**
 * Network first: the wasm and its JS wrapper are versioned together, so a stale
 * worker copy would break the core. The cache is only the offline fallback.
 */
async function wasm(request: Request): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.ok) {
      const copy = response.clone();
      void cache.put(WASM_URL, copy).catch(() => undefined);
      return response;
    }
  } catch {
    // Offline: fall through to the precached copy.
  }
  return (await cache.match(WASM_URL)) ?? Response.error();
}

/** Hashed build assets are immutable; other static files are refreshed in the background. */
async function staleWhileRevalidate(request: Request, cacheName: string): Promise<Response> {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then(async (response) => {
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  if (cached) return cached;
  return (await refresh) ?? Response.error();
}

function isStaticAsset(pathname: string): boolean {
  if (pathname.startsWith('/assets/')) return true;
  const dot = pathname.lastIndexOf('.');
  if (dot < 0) return false;
  return STATIC_EXTENSIONS.includes(pathname.slice(dot).toLowerCase());
}

function reply(event: ExtendableMessageEvent, message: VersionMessage): void {
  const source = event.source;
  if (source && 'postMessage' in source) source.postMessage(message);
}
