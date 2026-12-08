import './style.css';
import { loadVelocore } from './core/loader';
import { App } from './app/app';

const appRoot = document.getElementById('app');
if (appRoot) {
  appRoot.setAttribute('aria-busy', 'true');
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

async function boot(): Promise<void> {
  const core = await loadVelocore();
  const app = new App(core);
  (window as Window & { veloWeb?: App }).veloWeb = app;
  appRoot?.setAttribute('aria-busy', 'false');
}
