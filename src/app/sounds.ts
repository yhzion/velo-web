//! Activity sounds: the bell, notification and error tones, synthesised with WebAudio.
//!
//! Browsers start an `AudioContext` suspended and only a user gesture may resume it, so the
//! context is created lazily inside the first pointer/key gesture and nothing is scheduled
//! before then. A sound requested before that gesture is dropped and `onNeedsGesture` tells
//! the page to ask for one; the engine never queues a stale tone behind the gesture.
//!
//! Settings gate every tone: `enabled` is the person's sound switch and `volume` is the
//! percentage the settings screen stores (0–200 %, 100 % is the recorded level). A pane's own
//! mute and kind rules are the caller's business — the page asks `NotificationCenter` before
//! calling `play`, exactly as it does before posting a notification.
//!
//! The synthesis data (`SOUND_TONES`) and the context factory are plain values so tests can
//! inspect the schedule without an audio device; `SoundEngine.state()` is the small hook the
//! page exposes as `window.veloWeb.sounds.state()`.

export const SOUND_KINDS = ['bell', 'notification', 'error'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

/** One oscillator in a tone sequence: when it starts, how it sounds, and how loud it is. */
export interface SoundTone {
  /** Seconds from the start of the sequence. */
  readonly at: number;
  readonly frequency: number;
  readonly duration: number;
  readonly type: OscillatorType;
  /** Peak gain before the volume setting scales the whole sequence. */
  readonly gain: number;
  /** When set, the frequency glides linearly to this value over `duration`. */
  readonly slideTo?: number;
}

/**
 * The three tones, in seconds: the bell rings twice, the notification rises two steps, and the
 * error is two falling low pulses. Gains stay well below 1 so 200 % volume does not clip.
 */
export const SOUND_TONES: Readonly<Record<SoundKind, readonly SoundTone[]>> = {
  bell: [
    { at: 0, frequency: 880, duration: 1.1, type: 'sine', gain: 0.16 },
    { at: 0, frequency: 1760, duration: 0.6, type: 'sine', gain: 0.04 },
    { at: 0.16, frequency: 1318.5, duration: 0.9, type: 'sine', gain: 0.11 },
  ],
  notification: [
    { at: 0, frequency: 659.25, duration: 0.18, type: 'triangle', gain: 0.16 },
    { at: 0.1, frequency: 987.77, duration: 0.3, type: 'triangle', gain: 0.14 },
  ],
  error: [
    { at: 0, frequency: 220, duration: 0.22, type: 'square', gain: 0.09, slideTo: 174.61 },
    { at: 0.26, frequency: 196, duration: 0.32, type: 'square', gain: 0.09, slideTo: 146.83 },
  ],
};

/** What the person chose for sounds: the switch, and the volume percentage (0–200). */
export interface SoundPreferences {
  readonly enabled: boolean;
  readonly volume: number;
}

export interface SoundEngineOptions {
  /** Read the current settings on every `play`, so changes take effect at once. */
  preferences?: () => SoundPreferences;
  /** Build the context; tests inject a plain object with the WebAudio members the engine uses. */
  createContext?: () => AudioContext | null;
  /** Called once per gesture window when a sound was dropped because the context is locked. */
  onNeedsGesture?: (kind: SoundKind) => void;
  now?: () => number;
  /** The same tone is not repeated within this window; default 1.2 s. */
  minIntervalMs?: number;
}

/** The readable state the page exposes for tests, without touching the audio graph. */
export interface SoundEngineState {
  /** The origin can synthesise audio at all. */
  readonly supported: boolean;
  /** A user gesture resumed the context. */
  readonly unlocked: boolean;
  /** The context's state, or `none` before the first gesture created it. */
  readonly context: AudioContextState | 'none';
  readonly enabled: boolean;
  readonly volume: number;
  /** Tones scheduled since the page loaded. */
  readonly plays: number;
  readonly lastKind: SoundKind | null;
}

const DEFAULT_VOLUME = 100;
const DEFAULT_MIN_INTERVAL_MS = 1200;
const ATTACK_SECONDS = 0.01;
const SILENCE = 0.0001;

/** The alert kind a notification sound belongs to. */
export function soundForAlert(kind: string): SoundKind {
  switch (kind) {
    case 'error':
      return 'error';
    case 'blocked':
      return 'bell';
    default:
      return 'notification';
  }
}

/** The tone an activity state transition is worth, or null when the change is silent. */
export function soundForActivity(state: string): SoundKind | null {
  switch (state) {
    case 'blocked':
      return 'bell';
    case 'failed':
      return 'error';
    case 'done':
      return 'notification';
    default:
      return null;
  }
}

/** The settings picture a state readout needs; missing fields fall back to the defaults. */
function readPreferences(source: SoundPreferences | undefined): SoundPreferences {
  return {
    enabled: source?.enabled !== false,
    volume: typeof source?.volume === 'number' && Number.isFinite(source.volume) ? source.volume : DEFAULT_VOLUME,
  };
}

function defaultContext(): AudioContext | null {
  const scope = globalThis as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Constructor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Constructor) return null;
  try {
    return new Constructor();
  } catch {
    // A browser may refuse a context (no output device, sandbox policy); the page stays silent.
    return null;
  }
}

/**
 * The sound bench of one page. `attach` installs the gesture listeners; `play` schedules on an
 * already-running context and otherwise asks the page to prompt for a gesture.
 */
export class SoundEngine {
  private readonly options: SoundEngineOptions;
  private readonly preferencesOf: () => SoundPreferences;
  private readonly buildContext: () => AudioContext | null;
  private readonly injectedContext: boolean;
  private readonly clock: () => number;
  private readonly minIntervalMs: number;
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private unlocked = false;
  private noticed = false;
  private plays = 0;
  private lastKind: SoundKind | null = null;
  private readonly lastAt = new Map<SoundKind, number>();
  private detach: (() => void) | null = null;

  constructor(options: SoundEngineOptions = {}) {
    this.options = options;
    this.preferencesOf = options.preferences ?? (() => ({ enabled: true, volume: DEFAULT_VOLUME }));
    this.buildContext = options.createContext ?? defaultContext;
    this.injectedContext = options.createContext !== undefined;
    this.clock = options.now ?? (() => Date.now());
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  }

  /**
   * Listen for the first pointer, key or touch gesture and resume the context from inside it.
   * Returns a function that removes the listeners; `unlock` also stops them once it succeeds.
   */
  attach(target: EventTarget | null = typeof window === 'undefined' ? null : window): () => void {
    if (!target || this.unlocked) return () => undefined;
    const handler = (): void => {
      void this.unlock();
    };
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    for (const event of events) target.addEventListener(event, handler, { capture: true });
    this.detach = () => {
      for (const event of events) target.removeEventListener(event, handler, { capture: true } as EventListenerOptions);
      this.detach = null;
    };
    return () => this.detach?.();
  }

  /** Resume (or create) the context; call from inside a user gesture. */
  async unlock(): Promise<boolean> {
    if (this.unlocked && this.context?.state === 'running') return true;
    if (!this.context) {
      const context = this.buildContext();
      if (!context) return false;
      this.context = context;
      try {
        this.master = context.createGain();
        this.master.connect(context.destination);
      } catch {
        this.master = null;
      }
    }
    const context = this.context;
    try {
      if (context.state !== 'running') await context.resume();
    } catch {
      return false;
    }
    if (context.state !== 'running') return false;
    this.unlocked = true;
    this.noticed = false;
    this.detach?.();
    return true;
  }

  /**
   * Play one tone. Returns true when the tones were scheduled: the settings allow sound, the
   * context is running, and the same tone did not just play. A locked context (no gesture yet)
   * is not queued; `onNeedsGesture` fires once so the page can ask for a click or a key.
   */
  play(kind: SoundKind): boolean {
    const preferences = readPreferences(this.preferencesOf());
    if (!preferences.enabled || preferences.volume <= 0) return false;

    const now = this.clock();
    const previous = this.lastAt.get(kind);
    if (previous !== undefined && now - previous < this.minIntervalMs) return false;

    const context = this.context;
    if (!context) {
      this.inform(kind);
      return false;
    }
    if (context.state !== 'running') {
      if (context.state === 'suspended') void context.resume().catch(() => undefined);
      if (!this.unlocked) this.inform(kind);
      return false;
    }

    this.schedule(context, kind, preferences.volume);
    this.lastAt.set(kind, now);
    this.plays += 1;
    this.lastKind = kind;
    return true;
  }

  state(): SoundEngineState {
    const preferences = readPreferences(this.preferencesOf());
    return {
      supported: this.injectedContext || isAudioSupported(),
      unlocked: this.unlocked,
      context: this.context?.state ?? 'none',
      enabled: preferences.enabled,
      volume: preferences.volume,
      plays: this.plays,
      lastKind: this.lastKind,
    };
  }

  /** Stop the gesture listeners and close the audio graph. */
  dispose(): void {
    this.detach?.();
    try {
      void this.context?.close();
    } catch {
      // Already closed.
    }
    this.context = null;
    this.master = null;
    this.unlocked = false;
  }

  private schedule(context: AudioContext, kind: SoundKind, volume: number): void {
    const master = this.master;
    if (master) {
      const level = Math.min(2, Math.max(0, volume / 100));
      master.gain.setValueAtTime(level, context.currentTime);
    }
    const start = context.currentTime + 0.01;
    for (const tone of SOUND_TONES[kind]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = tone.type;
      const toneStart = start + tone.at;
      const toneEnd = toneStart + tone.duration;
      oscillator.frequency.setValueAtTime(tone.frequency, toneStart);
      if (tone.slideTo !== undefined) {
        oscillator.frequency.linearRampToValueAtTime(tone.slideTo, toneEnd);
      }
      gain.gain.setValueAtTime(SILENCE, toneStart);
      gain.gain.exponentialRampToValueAtTime(tone.gain, toneStart + ATTACK_SECONDS);
      gain.gain.exponentialRampToValueAtTime(SILENCE, toneEnd);
      oscillator.connect(gain);
      gain.connect(master ?? context.destination);
      oscillator.start(toneStart);
      oscillator.stop(toneEnd + 0.02);
    }
  }

  private inform(kind: SoundKind): void {
    if (this.noticed) return;
    this.noticed = true;
    this.options.onNeedsGesture?.(kind);
  }
}

/** Whether this global scope has a WebAudio constructor, without creating a context. */
function isAudioSupported(): boolean {
  const scope = globalThis as { AudioContext?: unknown; webkitAudioContext?: unknown };
  return typeof scope.AudioContext === 'function' || typeof scope.webkitAudioContext === 'function';
}
