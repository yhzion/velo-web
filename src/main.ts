import './style.css';
import { loadVelocore } from './core/loader';
import { App } from './app/app';
import { ensureManifestLink, mountUpdateBanner, registerPwa } from './pwa';

// The manifest link and theme colour come from pwa.ts so index.html stays the plain shell.
// Add them before boot: the browser can read the manifest while velocore.wasm loads.
ensureManifestLink();

const appRoot = document.getElementById('app');
if (appRoot) {
  appRoot.setAttribute('aria-busy', 'true');
}

// /sw.js is a build artifact emitted from src/sw.ts (see vite.config.ts); the dev server
// has no worker, so registration and the update banner run only in the production build.
if (import.meta.env.PROD) {
  void startPwa().catch((error: unknown) => console.error('Velo PWA failed', error));
}

boot().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const connection = document.getElementById('connection');
  if (connection) {
    connection.textContent = `시작 실패: ${message}`;
    connection.className = 'error';
  }
  console.error(error);
});

/** Load the vendored faces before first paint so Nerd Font icons never flash as tofu. */
async function loadVeloFonts(): Promise<void> {
  if (!('fonts' in document)) return;
  await Promise.allSettled([
    document.fonts.load('13px "JetBrains Mono"'),
    document.fonts.load('13px "D2Coding"'),
    document.fonts.load('13px "OpenMono Nerd"', '\uf17c'),
  ]);
}

async function boot(): Promise<void> {
  await loadVeloFonts();
  const core = await loadVelocore();
  const app = new App(core);
  (window as Window & { veloWeb?: App }).veloWeb = app;
  appRoot?.setAttribute('aria-busy', 'false');
}

/** Register the service worker and mount the "새 버전" banner above the app. */
async function startPwa(): Promise<void> {
  const pwa = await registerPwa({ installManifest: false });
  if (pwa) mountUpdateBanner(pwa);
}
