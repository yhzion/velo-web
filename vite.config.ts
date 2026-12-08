import { defineConfig } from 'vite';

// velocore.wasm is served from public/ (scripts/sync-core.sh copies it from velo-android).
// Tunnel hostnames are random (*.trycloudflare.com, *.pinggy-free.link, …); Vite blocks unknown Host headers.
// The dev server also fronts a Rex server so a page and its API share one origin (no mixed
// content, no Origin authorization): put the Rex address here.
const rexProxy = 'http://127.0.0.1:47311';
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
});
