import { loadVelocore, type Core, type Pane } from './core/loader';
import './style.css';

const status = document.getElementById('status')!;
const screen = document.getElementById('screen')!;
const vt = document.getElementById('vt') as HTMLTextAreaElement;

let core: Core | null = null;
let pane: Pane | null = null;

function show(): void {
  screen.textContent = pane ? pane.text() : '';
}

function bootScreen(): void {
  if (!pane) return;
  pane.write('\x1b[31mHello\x1b[0m \x1b[32mwasm\x1b[0m — the Velo terminal core.\r\n');
  pane.write('Type a VT string above and press Write.\r\n');
  show();
}

async function boot(): Promise<void> {
  try {
    core = await loadVelocore();
    status.textContent = 'core ready (velocore ABI 1)';
    pane = core.createPane();
    bootScreen();
  } catch (error) {
    status.textContent = `core failed: ${(error as Error).message}`;
    console.error(error);
  }
}

document.getElementById('send')!.addEventListener('click', () => {
  if (!pane) return;
  pane.write(vt.value);
  vt.value = '';
  show();
});

document.getElementById('reset')!.addEventListener('click', () => {
  if (!pane || !core) return;
  pane.destroy();
  pane = core.createPane();
  bootScreen();
});

void boot();
