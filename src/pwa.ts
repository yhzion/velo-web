//! PWA surface for Velo Web: registers the service worker built from `src/sw.ts`,
//! watches a newly installed worker, exposes the update-check API, and mounts the
//! Korean "new version" banner. The shell integration (`src/app/app.ts`) is owned by
//! another issue; it only needs to call `registerPwa()` once after boot and, when it
//! wants the banner, `mountUpdateBanner(controller)`.
//!
//! Build contract: `src/sw.ts` is type-checked by `tsc` but not emitted by the Vite
//! client build, so the site must publish its compiled output at the root as
//! `/sw.js` (module worker). A root-scoped script is required: a worker under
//! `/assets/` or `/src/` can only control that path, never the app shell.

/** Default service worker URL: root-scoped `/sw.js` compiled from `src/sw.ts`. */
export const SERVICE_WORKER_URL = '/sw.js';

/** Manifest emitted from `public/manifest.webmanifest`. */
export const MANIFEST_URL = '/manifest.webmanifest';

const THEME_COLOR = '#101014';
const DEFAULT_UPDATE_INTERVAL_MS = 5 * 60 * 1000;
const VERSION_TIMEOUT_MS = 3000;
const APPLY_TIMEOUT_MS = 5000;

/** A worker is installed and waiting to replace the one controlling the page. */
export interface PwaUpdate {
  /** Cache version reported by the waiting worker (`CACHE_VERSION` in `src/sw.ts`). */
  readonly version: string;
  /** Always true today: the worker waits, and applying it reloads the page. */
  readonly waiting: boolean;
}

export type PwaUpdateListener = (update: PwaUpdate | null) => void;

export interface PwaOptions {
  /** Worker URL; default `SERVICE_WORKER_URL`. Must be same-origin and served from `/`. */
  url?: string;
  /** Registration scope; default `/`. */
  scope?: string;
  /** Poll `registration.update()` at this interval; `0` disables polling. Default 5 minutes. */
  updateIntervalMs?: number;
  /** Add `<link rel="manifest">` and the theme-color meta when the page lacks them. Default true. */
  installManifest?: boolean;
  /** Called once per waiting worker, when a new version becomes available. */
  onUpdateAvailable?: (update: PwaUpdate) => void;
  /** Called right before the page reloads onto the new worker. */
  onUpdateApplied?: () => void;
  /** Registration or update-check failure. Background checks may report repeatedly. */
  onError?: (error: Error) => void;
}

export interface PwaController {
  readonly registration: ServiceWorkerRegistration;
  /** The waiting update, or null when the page is on the newest installed worker. */
  readonly update: PwaUpdate | null;
  /** Force a fresh update check and resolve with any waiting update. */
  checkForUpdate(): Promise<PwaUpdate | null>;
  /**
   * Tell the waiting worker to take over and reload the page onto it.
   * Resolves false when there is nothing waiting, another apply is in flight, or the
   * browser never fired `controllerchange` (the page then stays on the old worker).
   */
  applyUpdate(): Promise<boolean>;
  /** Observe update availability; returns an unsubscribe function. */
  subscribe(listener: PwaUpdateListener): () => void;
  /** Stop polling, drop listeners and detach from the registration. */
  dispose(): void;
}

// Messages shared with src/sw.ts; the worker is a separate bundle, so these are
// duplicated there on purpose. Keep both sides in sync.
interface GetVersionMessage {
  type: 'VELO_GET_VERSION';
}

interface SkipWaitingMessage {
  type: 'VELO_SKIP_WAITING';
}

interface VersionMessage {
  type: 'VELO_VERSION';
  version: string;
}

class PwaHandle implements PwaController {
  readonly registration: ServiceWorkerRegistration;

  private readonly options: PwaOptions;
  private readonly listeners = new Set<PwaUpdateListener>();
  private current: PwaUpdate | null = null;
  private timer: number | null = null;
  private disposed = false;
  private applying = false;
  private notifiedWorker: ServiceWorker | null = null;
  private controllerChange: ((changed: boolean) => void) | null = null;

  constructor(registration: ServiceWorkerRegistration, options: PwaOptions) {
    this.registration = registration;
    this.options = options;
    registration.addEventListener('updatefound', this.onUpdateFound);
    navigator.serviceWorker.addEventListener('controllerchange', this.onControllerChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    const interval = options.updateIntervalMs ?? DEFAULT_UPDATE_INTERVAL_MS;
    if (interval > 0) {
      this.timer = window.setInterval(() => void this.checkForUpdate(), interval);
    }
  }

  get update(): PwaUpdate | null {
    return this.current;
  }

  subscribe(listener: PwaUpdateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async checkForUpdate(): Promise<PwaUpdate | null> {
    if (this.disposed) return null;
    try {
      await this.registration.update();
    } catch (error) {
      this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
    return this.refresh();
  }

  async applyUpdate(): Promise<boolean> {
    if (this.applying || this.disposed) return false;
    const waiting = this.registration.waiting;
    if (!waiting) return false;
    this.applying = true;
    try {
      const changed = await this.waitForControllerChange(waiting);
      if (!changed || this.disposed) return false;
      this.options.onUpdateApplied?.();
      window.location.reload();
      return true;
    } finally {
      this.applying = false;
      this.controllerChange = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.registration.removeEventListener('updatefound', this.onUpdateFound);
    navigator.serviceWorker.removeEventListener('controllerchange', this.onControllerChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.listeners.clear();
  }

  /** Resolve true when the new worker claims the page, false after a timeout. */
  private waitForControllerChange(waiting: ServiceWorker): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (changed: boolean): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.controllerChange = null;
        resolve(changed);
      };
      this.controllerChange = finish;
      const timer = window.setTimeout(() => finish(false), APPLY_TIMEOUT_MS);
      const message: SkipWaitingMessage = { type: 'VELO_SKIP_WAITING' };
      waiting.postMessage(message);
    });
  }

  private readonly onControllerChange = (): void => {
    this.controllerChange?.(true);
  };

  private readonly onUpdateFound = (): void => {
    const worker = this.registration.installing;
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') void this.refresh();
    });
  };

  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') void this.checkForUpdate();
  };

  private async refresh(): Promise<PwaUpdate | null> {
    if (this.disposed) return null;
    const waiting = this.registration.waiting;
    if (!waiting) {
      if (this.current) this.emit(null);
      return null;
    }
    if (this.current && this.notifiedWorker === waiting) return this.current;
    const version = await this.askVersion(waiting);
    if (this.disposed) return null;
    // The worker may have taken over (or been superseded) while we asked.
    if (this.registration.waiting !== waiting) return null;
    const update: PwaUpdate = { version, waiting: true };
    this.notifiedWorker = waiting;
    this.emit(update);
    this.options.onUpdateAvailable?.(update);
    return update;
  }

  /** Ask the waiting worker for its cache version; "unknown" if it does not answer. */
  private askVersion(worker: ServiceWorker): Promise<string> {
    const container = navigator.serviceWorker;
    return new Promise<string>((resolve) => {
      let settled = false;
      const finish = (version: string): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        container.removeEventListener('message', onMessage);
        resolve(version);
      };
      const onMessage = (event: MessageEvent): void => {
        const message = event.data as VersionMessage | null;
        if (message !== null && message.type === 'VELO_VERSION' && typeof message.version === 'string') {
          finish(message.version);
        }
      };
      const timer = window.setTimeout(() => finish('unknown'), VERSION_TIMEOUT_MS);
      container.addEventListener('message', onMessage);
      const request: GetVersionMessage = { type: 'VELO_GET_VERSION' };
      worker.postMessage(request);
    });
  }

  private emit(update: PwaUpdate | null): void {
    this.current = update;
    for (const listener of this.listeners) listener(update);
  }
}

/**
 * Register the service worker and start watching for a newer build.
 *
 * The worker installs beside the current one and waits (`src/sw.ts` does not call
 * `skipWaiting` on install), so an open page keeps running until the operator
 * applies the update. Availability is reported through `subscribe`,
 * `onUpdateAvailable`, and the `update` getter; `checkForUpdate()` forces a fetch,
 * and `applyUpdate()` posts `VELO_SKIP_WAITING`, reloads on `controllerchange`, and
 * returns false if the new worker never claims the page.
 *
 * Returns null when the browser has no service worker, the page is not a secure
 * context, or registration fails (reported through `onError`).
 *
 * @example
 * const pwa = await registerPwa();
 * if (pwa) mountUpdateBanner(pwa);
 */
export async function registerPwa(options: PwaOptions = {}): Promise<PwaController | null> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null;
  if (options.installManifest !== false) ensureManifestLink();
  try {
    const registration = await navigator.serviceWorker.register(options.url ?? SERVICE_WORKER_URL, {
      scope: options.scope ?? '/',
      type: 'module',
      updateViaCache: 'none',
    });
    const controller = new PwaHandle(registration, options);
    // A worker may have been left waiting by a previous page session.
    if (registration.waiting) void controller.checkForUpdate();
    return controller;
  } catch (error) {
    options.onError?.(error instanceof Error ? error : new Error(String(error)));
    return null;
  }
}

/** Adds `<link rel="manifest">` and the theme-color meta when the page lacks them,
 * so `public/manifest.webmanifest` ships without editing the page shell. */
export function ensureManifestLink(url = MANIFEST_URL, themeColor = THEME_COLOR): void {
  const head = document.head;
  if (!head) return;
  if (!head.querySelector('link[rel="manifest"]')) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = url;
    head.append(link);
  }
  if (!head.querySelector('meta[name="theme-color"]')) {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = themeColor;
    head.append(meta);
  }
}

export interface UpdateBannerCopy {
  readonly title?: string;
  readonly detail?: string;
  readonly apply?: string;
  readonly later?: string;
  readonly failed?: string;
}

export interface UpdateBannerOptions {
  /** Mount point; default `document.body`. */
  host?: HTMLElement;
  copy?: UpdateBannerCopy;
  /** Called when the operator presses 업데이트. */
  onApply?: () => void;
  /** Called when the operator presses 나중에. */
  onDismiss?: () => void;
}

export interface UpdateBanner {
  readonly element: HTMLElement;
  /** Show for a waiting update; hide on null or a version the operator dismissed. */
  show(update: PwaUpdate | null): void;
  hide(): void;
  dispose(): void;
}

const DEFAULT_COPY: Required<UpdateBannerCopy> = {
  title: '새 버전이 준비되었습니다',
  detail: '업데이트하면 페이지가 다시 열립니다.',
  apply: '업데이트',
  later: '나중에',
  failed: '업데이트를 적용하지 못했습니다. 페이지를 새로 고침해 주세요.',
};

/**
 * Mount the update banner for a registered controller. It stays hidden until a
 * waiting worker appears, offers 업데이트 (apply + reload) and 나중에 (dismiss this
 * version), and lives above the app as a status live region.
 */
export function mountUpdateBanner(controller: PwaController, options: UpdateBannerOptions = {}): UpdateBanner {
  const doc = options.host?.ownerDocument ?? document;
  const host = options.host ?? doc.body;
  if (!host) throw new Error('mountUpdateBanner: document.body is not available yet');
  const copy: Required<UpdateBannerCopy> = { ...DEFAULT_COPY, ...options.copy };

  const element = doc.createElement('div');
  element.className = 'velo-update-banner';
  element.setAttribute('role', 'status');
  element.setAttribute('aria-live', 'polite');
  element.style.cssText = [
    'position:fixed',
    'left:50%',
    'bottom:calc(12px + env(safe-area-inset-bottom, 0px))',
    'transform:translateX(-50%)',
    'display:none',
    'align-items:center',
    'gap:12px',
    'max-width:min(92vw, 560px)',
    'padding:8px 10px 8px 12px',
    'border:1px solid var(--border, #2a2a33)',
    'border-radius:8px',
    'background:var(--surface, #191921)',
    'color:var(--fg, #e6e6ea)',
    'box-shadow:0 6px 24px rgb(0 0 0 / 35%)',
    'z-index:2147483647',
  ].join(';');

  const body = doc.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0';
  const title = doc.createElement('strong');
  title.style.fontWeight = '600';
  title.textContent = copy.title;
  const detail = doc.createElement('span');
  detail.style.color = 'var(--muted, #9a9aa6)';
  detail.style.fontSize = '12px';
  detail.textContent = copy.detail;
  body.append(title, detail);

  const applyButton = doc.createElement('button');
  applyButton.type = 'button';
  applyButton.textContent = copy.apply;
  const laterButton = doc.createElement('button');
  laterButton.type = 'button';
  laterButton.textContent = copy.later;

  let dismissed: string | null = null;

  const show = (update: PwaUpdate | null): void => {
    if (!update) {
      element.style.display = 'none';
      return;
    }
    if (update.version === dismissed) return;
    dismissed = null;
    applyButton.disabled = false;
    title.textContent = copy.title;
    detail.textContent = update.version === 'unknown' ? copy.detail : `${copy.detail} (${update.version})`;
    element.style.display = 'flex';
  };

  const hide = (): void => {
    element.style.display = 'none';
  };

  applyButton.addEventListener('click', () => {
    applyButton.disabled = true;
    options.onApply?.();
    void controller
      .applyUpdate()
      .then((applied) => {
        if (applied) return; // the page reloads onto the new worker
        applyButton.disabled = false;
        detail.textContent = copy.failed;
      })
      .catch((error: unknown) => {
        applyButton.disabled = false;
        detail.textContent = copy.failed;
        console.error('Velo update failed', error);
      });
  });

  laterButton.addEventListener('click', () => {
    dismissed = controller.update?.version ?? null;
    hide();
    options.onDismiss?.();
  });

  element.append(body, applyButton, laterButton);
  host.append(element);
  const unsubscribe = controller.subscribe(show);
  show(controller.update);

  return {
    element,
    show,
    hide,
    dispose: () => {
      unsubscribe();
      element.remove();
    },
  };
}
