//! QR pairing: read a Rex address from the camera with the browser's BarcodeDetector, or
//! type it when the camera or detector is unavailable. The overlay owns its DOM, its key
//! listener, and every camera track, and releases all of them when it closes.

const STYLE_ID = 'velo-qr-style';

/** How often the detector looks at the viewfinder. */
const DETECT_INTERVAL_MS = 180;
/** The same rejected code is reported at most once per this window. */
const REPEAT_WINDOW_MS = 2500;

export interface QrScannerOptions {
  /** Element to mount the overlay into; defaults to `document.body`. */
  parent?: HTMLElement;
  /** Address pre-filled in the manual-entry field. */
  initial?: string;
  /** Heading shown above the viewfinder. */
  title?: string;
}

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;
declare global {
  interface Window {
    /** Experimental QR/1D detector; absent from lib.dom. */
    BarcodeDetector?: BarcodeDetectorCtor;
  }
}


/**
 * The address a QR code or the manual field may carry: an `https://` URL, or a bare host
 * (a tailnet MagicDNS name such as `rex.example.ts.net`) that becomes one. Everything else,
 * including `http://` and `ws(s)://`, is refused.
 */
export function normalizeRexAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  let url: URL;
  try {
    url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname === '') return null;
  // A pairing address is a location, never a credential carrier.
  url.username = '';
  url.password = '';
  if (url.pathname === '/' && url.search === '' && url.hash === '') return url.origin;
  return url.toString();
}

/** Open the overlay and resolve with an accepted address, or `null` when cancelled. */
export function openQrScanner(options: QrScannerOptions = {}): Promise<string | null> {
  return new QrScanner(options).open();
}

class QrScanner {
  private readonly parent: HTMLElement;
  private readonly title: string;
  private readonly initial: string;

  private root: HTMLDivElement | null = null;
  private video: HTMLVideoElement | null = null;
  private hint: HTMLDivElement | null = null;
  private input: HTMLInputElement | null = null;
  private error: HTMLParagraphElement | null = null;
  private detector: BarcodeDetectorLike | null = null;
  private stream: MediaStream | null = null;
  private timer: number | null = null;
  private detecting = false;
  private closed = false;
  private lastRejected = '';
  private lastRejectedAt = 0;
  private previousFocus: HTMLElement | null = null;
  private resolve: (value: string | null) => void = () => { };

  constructor(options: QrScannerOptions) {
    this.parent = options.parent ?? document.body;
    this.title = options.title ?? 'QR로 연결';
    this.initial = options.initial ?? '';
  }

  open(): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      this.resolve = resolve;
      this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.mount();
      this.wireEvents();
      void this.startCamera();
    });
  }

  private mount(): void {
    acquireStyles();
    const root = document.createElement('div');
    root.className = 'velo-qr';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', this.title);
    root.tabIndex = -1;

    const panel = document.createElement('div');
    panel.className = 'velo-qr-panel';

    const heading = document.createElement('h2');
    heading.textContent = this.title;

    const help = document.createElement('p');
    help.className = 'velo-qr-help';
    help.textContent = 'Rex 서버의 QR 코드를 비추거나 주소를 직접 입력하세요.';

    const stage = document.createElement('div');
    stage.className = 'velo-qr-stage';
    const video = document.createElement('video');
    video.className = 'velo-qr-video';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('aria-hidden', 'true');
    const hint = document.createElement('div');
    hint.className = 'velo-qr-hint';
    hint.textContent = '카메라를 준비하는 중…';
    stage.append(video, hint);

    const form = document.createElement('form');
    form.className = 'velo-qr-form';
    form.noValidate = true;
    const label = document.createElement('label');
    label.className = 'velo-qr-label';
    label.textContent = '서버 주소';
    const field = document.createElement('input');
    field.name = 'address';
    field.type = 'text';
    field.spellcheck = false;
    field.autocomplete = 'off';
    field.inputMode = 'url';
    field.placeholder = 'https://rex.example.ts.net';
    field.value = this.initial;
    field.setAttribute('aria-label', 'Rex 서버 주소');
    label.append(field);

    const error = document.createElement('p');
    error.className = 'velo-qr-error';
    error.setAttribute('role', 'alert');

    const actions = document.createElement('div');
    actions.className = 'velo-qr-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'velo-qr-cancel';
    cancel.textContent = '취소';
    const accept = document.createElement('button');
    accept.type = 'submit';
    accept.textContent = '연결';
    actions.append(cancel, accept);

    form.append(label, error, actions);
    panel.append(heading, help, stage, form);
    root.append(panel);

    this.parent.append(root);
    this.root = root;
    this.video = video;
    this.hint = hint;
    this.input = field;
    this.error = error;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submitManual();
    });
    cancel.addEventListener('click', () => this.finish(null));
    root.addEventListener('pointerdown', (event) => {
      if (event.target === root) this.finish(null);
    });

    root.focus();
  }

  private wireEvents(): void {
    document.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('pagehide', this.onPageHide);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.finish(null);
  };

  private readonly onPageHide = (): void => {
    this.finish(null);
  };

  private async startCamera(): Promise<void> {
    const detectorCtor = barcodeDetectorCtor();
    const mediaDevices = navigator.mediaDevices;
    if (!detectorCtor || typeof mediaDevices?.getUserMedia !== 'function') {
      this.manualOnly(
        detectorCtor
          ? '카메라를 사용할 수 없습니다. 주소를 직접 입력하세요.'
          : '이 브라우저에는 QR 스캐너가 없습니다. 주소를 직접 입력하세요.',
      );
      return;
    }
    this.detector = makeDetector(detectorCtor);
    if (!this.detector) {
      this.manualOnly('QR 스캐너를 준비할 수 없습니다. 주소를 직접 입력하세요.');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
    } catch (error) {
      this.manualOnly(cameraProblem(error));
      return;
    }
    if (this.closed) {
      stopStream(stream);
      return;
    }
    this.stream = stream;

    const video = this.video;
    if (!video) {
      this.finish(null);
      return;
    }
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      // A refused autoplay leaves the viewfinder empty; manual entry still works.
    }
    if (this.closed) return;
    video.classList.add('on');
    this.setHint('QR 코드를 비추세요');
    this.scheduleDetect();
  }

  private scheduleDetect(): void {
    if (this.closed) return;
    this.timer = window.setTimeout(() => void this.detectOnce(), DETECT_INTERVAL_MS);
  }

  private async detectOnce(): Promise<void> {
    this.timer = null;
    if (this.closed) return;
    const video = this.video;
    const detector = this.detector;
    if (video && detector && video.readyState >= 2 && !this.detecting) {
      this.detecting = true;
      try {
        this.consider(await detector.detect(video));
      } catch {
        // A single unreadable frame is not fatal; look again on the next tick.
      } finally {
        this.detecting = false;
      }
    }
    if (!this.closed) this.scheduleDetect();
  }

  private consider(codes: DetectedBarcode[]): void {
    for (const code of codes) {
      const raw = (code.rawValue ?? '').trim();
      if (raw === '') continue;
      const address = normalizeRexAddress(raw);
      if (address) {
        this.finish(address);
        return;
      }
      const now = Date.now();
      if (raw === this.lastRejected && now - this.lastRejectedAt < REPEAT_WINDOW_MS) continue;
      this.lastRejected = raw;
      this.lastRejectedAt = now;
      this.setError(`https 주소만 사용할 수 있습니다: ${clip(raw)}`);
    }
  }

  private submitManual(): void {
    const raw = this.input?.value ?? '';
    const address = normalizeRexAddress(raw);
    if (!address) {
      this.setError('https://로 시작하는 주소만 사용할 수 있습니다');
      this.input?.focus();
      return;
    }
    this.finish(address);
  }

  private manualOnly(message: string): void {
    this.stopCamera();
    this.video?.classList.remove('on');
    this.setHint(message);
    if (this.closed) return;
    this.input?.focus();
  }

  private setHint(text: string): void {
    const hint = this.hint;
    if (!hint) return;
    hint.textContent = text;
    hint.classList.remove('hidden');
  }

  private setError(text: string): void {
    if (this.error) this.error.textContent = text;
  }

  private stopCamera(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.detector = null;
    if (this.stream) {
      stopStream(this.stream);
      this.stream = null;
    }
    const video = this.video;
    if (video) video.srcObject = null;
  }

  private finish(value: string | null): void {
    if (this.closed) return;
    this.closed = true;
    this.stopCamera();
    document.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('pagehide', this.onPageHide);
    this.root?.remove();
    this.root = null;
    this.video = null;
    this.hint = null;
    this.input = null;
    this.error = null;
    releaseStyles();
    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous?.isConnected) {
      try {
        previous.focus();
      } catch {
        // The old focus target may have become unfocusable; not worth forcing.
      }
    }
    this.resolve(value);
  }
}

let styleUsers = 0;

function acquireStyles(): void {
  if (document.getElementById(STYLE_ID)) {
    styleUsers += 1;
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = QR_CSS;
  document.head.append(style);
  styleUsers += 1;
}

function releaseStyles(): void {
  styleUsers = Math.max(0, styleUsers - 1);
  if (styleUsers === 0) document.getElementById(STYLE_ID)?.remove();
}

function barcodeDetectorCtor(): BarcodeDetectorCtor | null {
  const ctor = window.BarcodeDetector;
  return typeof ctor === 'function' ? ctor : null;
}

function makeDetector(ctor: BarcodeDetectorCtor): BarcodeDetectorLike | null {
  try {
    return new ctor({ formats: ['qr_code'] });
  } catch {
    try {
      return new ctor();
    } catch {
      return null;
    }
  }
}

function cameraProblem(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '카메라 권한이 거부되었습니다. 주소를 직접 입력하세요.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return '카메라를 찾을 수 없습니다. 주소를 직접 입력하세요.';
  }
  return '카메라를 열 수 없습니다. 주소를 직접 입력하세요.';
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

function clip(text: string): string {
  return text.length <= 64 ? text : `${text.slice(0, 61)}…`;
}

const QR_CSS = `
.velo-qr {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.72);
}
.velo-qr:focus { outline: none; }
.velo-qr-panel {
  width: min(420px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 20px;
  color: #e6e6ea;
  background: #191921;
  border: 1px solid #2a2a33;
  border-radius: 12px;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
  font: 14px/1.4 ui-sans-serif, system-ui, sans-serif;
}
.velo-qr-panel h2 { margin: 0 0 4px; font-size: 16px; }
.velo-qr-help { margin: 0 0 12px; color: #9a9aa6; font-size: 12px; }
.velo-qr-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 4 / 3;
  margin-bottom: 12px;
  overflow: hidden;
  background: #0c0c10;
  border: 1px solid #2a2a33;
  border-radius: 8px;
}
.velo-qr-video { display: none; width: 100%; height: 100%; object-fit: cover; }
.velo-qr-video.on { display: block; }
.velo-qr-hint {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  color: #9a9aa6;
  font-size: 12px;
  text-align: center;
  pointer-events: none;
}
.velo-qr-hint.hidden { display: none; }
.velo-qr-form { display: flex; flex-direction: column; gap: 8px; }
.velo-qr-label { display: flex; flex-direction: column; gap: 4px; color: #9a9aa6; font-size: 12px; }
.velo-qr-form input {
  font: inherit;
  color: #e6e6ea;
  background: #0c0c10;
  border: 1px solid #2a2a33;
  border-radius: 6px;
  padding: 6px 8px;
}
.velo-qr-form input:focus { outline: 2px solid #58c4dc; outline-offset: -1px; }
.velo-qr-error { margin: 0; min-height: 1.2em; color: #e06c75; font-size: 12px; }
.velo-qr-actions { display: flex; justify-content: flex-end; gap: 8px; }
.velo-qr-actions button {
  font: inherit;
  color: #e6e6ea;
  background: #191921;
  border: 1px solid #2a2a33;
  border-radius: 6px;
  padding: 5px 12px;
  cursor: pointer;
}
.velo-qr-actions button:hover { border-color: #58c4dc; }
.velo-qr-actions button[type='submit'] {
  color: #101014;
  background: #58c4dc;
  border-color: #58c4dc;
  font-weight: 600;
}
`;
