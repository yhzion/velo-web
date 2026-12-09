import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// velocore.wasm is served from public/ (scripts/sync-core.sh copies it from velo-android).
// Tunnel hostnames are random (*.trycloudflare.com, *.pinggy-free.link, …); Vite blocks unknown Host headers.
// The dev server also fronts a Rex server so a page and its API share one origin (no mixed
// content, no Origin authorization): put the Rex address here.
const rexProxy = 'http://127.0.0.1:47311';
const root = fileURLToPath(new URL('.', import.meta.url));

// The service worker in src/sw.ts is a second build entry: it must ship at the site root as
// /sw.js (module worker, scope /) so it can control the app shell, not only /assets/. Vite
// hashes client entries into /assets/, so name the sw entry explicitly and let the rest keep
// the default layout. src/sw.ts imports nothing, so no shared chunk lands beside it.
export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    allowedHosts: ['.trycloudflare.com', '.pinggy-free.link', '.pinggy.net', '.lhr.life', '.localhost.run', '.serveo.net', '.serveousercontent.com', '.tunnelmole.net'],
    proxy: {
      '/api': { target: rexProxy, ws: true },
      '/llms.txt': { target: rexProxy },
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: `${root}index.html`,
        sw: `${root}src/sw.ts`,
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
