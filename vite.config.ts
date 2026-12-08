import { defineConfig } from 'vite';

// velocore.wasm is served from public/ (scripts/sync-core.sh copies it from velo-android).
export default defineConfig({
  server: { host: '127.0.0.1', port: 5173 },
});
