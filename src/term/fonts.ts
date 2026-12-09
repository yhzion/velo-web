//! Terminal appearance: which font the grid is drawn with, its size, the cursor's shape, and
//! text contrast.
//!
//! The Android app ships OpenMono Nerd as a font asset and tells the native core to apply
//! these settings. A page cannot bundle a font binary from this module, and it does not ask
//! the wasm core either: the font is a CSS family that the device already has (or a face the
//! person imports from a file), and the canvas drawing code reads the settings from here.
//! Nothing in this file touches the network — the default stack only names locally installed
//! families, and an import is a `File` the person picked.

/** How a program that asks for no cursor shape draws it (Android's `CursorStyle`). */
export type CursorStyle = 'block' | 'bar' | 'underline';

/** A terminal font family, bundled by name or imported as a `FontFace`. */
export interface FontFamily {
  /** Stable id: a bundled id, or `import:<n>` for a face imported this session. */
  id: string;
  /** What the settings screen shows. */
  label: string;
  /** A CSS `font-family` value. */
  stack: string;
}

/** Everything in this module that the person can change (Android's terminal appearance). */
export interface AppearanceSettings {
  /** A `FontFamily.id`; an id the device no longer has falls back to the default. */
  fontFamily: string;
  /** Cell font size in CSS px. */
  fontSizePx: number;
  cursorStyle: CursorStyle;
  /** Keep `cursorStyle` even when a program asks for another shape. */
  forceCursorStyle: boolean;
  /** Lighten or darken text that is too close to its background to read. */
  textContrast: boolean;
}

/** The localStorage keys this module owns. Values are strings, read defensively. */
export const STORAGE_KEYS = {
  /** A `FontFamily.id`. */
  fontFamily: 'velo-web:font',
  /** An integer px value, 8..28 (also what `view.ts` already stores). */
  fontSizePx: 'velo-web:font-size',
  /** `block` | `bar` | `underline`. */
  cursorStyle: 'velo-web:cursor-style',
  /** `1` or `0`. */
  forceCursorStyle: 'velo-web:force-cursor-style',
  /** `1` or `0`; on by default, as in Rex. */
  textContrast: 'velo-web:text-contrast',
} as const;

export const FONT_SIZE_MIN = 8;
export const FONT_SIZE_MAX = 28;
export const DEFAULT_FONT_SIZE = 13;

/**
 * The tail every stack ends with. It is the stack `render.ts` drew with before the setting
 * existed, so a device without OpenMono Nerd renders exactly as it did.
 */
const GENERIC_MONO_STACK =
  '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';

/** OpenMono Nerd under the names its installed and downloaded builds use, then the old stack. */
export const OPENMONO_NERD_STACK = `"OpenMono Nerd", "OpenMono Nerd Font", "OpenMono Nerd Font Mono", "OpenMonoNerd", ${GENERIC_MONO_STACK}`;

/** The stack a pane draws with until someone chooses another family. */
export const DEFAULT_FONT_STACK = OPENMONO_NERD_STACK;

export const BUNDLED_FONTS: readonly FontFamily[] = [
  { id: 'openmono-nerd', label: 'OpenMono Nerd', stack: OPENMONO_NERD_STACK },
  {
    id: 'openmono',
    label: 'OpenMono',
    stack: `"OpenMono", "OpenMono Font", ${GENERIC_MONO_STACK}`,
  },
  { id: 'jetbrains', label: 'JetBrains Mono', stack: GENERIC_MONO_STACK },
  {
    id: 'fira-code',
    label: 'Fira Code',
    stack: `"Fira Code", "FiraCode", ${GENERIC_MONO_STACK}`,
  },
  {
    id: 'cascadia-code',
    label: 'Cascadia Code',
    stack: `"Cascadia Code", "CascadiaCode", ${GENERIC_MONO_STACK}`,
  },
  {
    id: 'd2coding',
    label: 'D2Coding',
    stack: `"D2Coding", "D2Coding Ligature", ${GENERIC_MONO_STACK}`,
  },
  {
    id: 'system',
    label: 'System monospace',
    stack: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
  },
];

export const DEFAULT_FONT_FAMILY_ID = 'openmono-nerd';

export const DEFAULT_APPEARANCE: Readonly<AppearanceSettings> = Object.freeze({
  fontFamily: DEFAULT_FONT_FAMILY_ID,
  fontSizePx: DEFAULT_FONT_SIZE,
  cursorStyle: 'block',
  forceCursorStyle: false,
  textContrast: true,
});

// --- Font families -----------------------------------------------------------------------

const bundledById = new Map(BUNDLED_FONTS.map((font) => [font.id, font]));
const importedById = new Map<string, ImportedFont>();
let importSeq = 0;

interface ImportedFont extends FontFamily {
  face: FontFace;
  /** Kept alive because the `FontFace` buffer source is not guaranteed to be copied. */
  source: ArrayBuffer;
}

/** Every family the settings screen can offer: the bundled names, then this session's imports. */
export function availableFontFamilies(): FontFamily[] {
  const bundled = BUNDLED_FONTS.map((font) => ({ ...font }));
  const imported = [...importedById.values()].map(({ id, label, stack }) => ({ id, label, stack }));
  return [...bundled, ...imported];
}

/** The family for `id`, or the default when this device does not have it (e.g. a stale import). */
export function fontFamilyFor(id: string | null | undefined): FontFamily {
  if (id) {
    const imported = importedById.get(id);
    if (imported) return { id: imported.id, label: imported.label, stack: imported.stack };
    const bundled = bundledById.get(id);
    if (bundled) return { ...bundled };
  }
  return { ...(bundledById.get(DEFAULT_FONT_FAMILY_ID) as FontFamily) };
}

/** The CSS `font-family` value for a family id, with the default stack for an unknown id. */
export function fontStackFor(id: string | null | undefined): string {
  return fontFamilyFor(id).stack;
}

/** True when `id` names a face this page imported (and can still dispose). */
export function isImportedFont(id: string): boolean {
  return importedById.has(id);
}

/** A canvas `font` value for the chosen family, matching the weight and slant of a cell. */
export function cssFont(
  settings: AppearanceSettings,
  options: { bold?: boolean; italic?: boolean } = {},
): string {
  const weight = options.bold ? '700' : '400';
  const slant = options.italic ? 'italic ' : '';
  return `${slant}${weight} ${settings.fontSizePx}px ${fontStackFor(settings.fontFamily)}`;
}

/** Set the canvas font for a cell. The caller decides when to measure again. */
export function applyFont(
  ctx: CanvasRenderingContext2D,
  settings: AppearanceSettings,
  options: { bold?: boolean; italic?: boolean } = {},
): void {
  ctx.font = cssFont(settings, options);
}

// --- Local font import -------------------------------------------------------------------

interface SfntNames {
  family: string | null;
  subfamily: string | null;
  /** A font that draws its own colors (emoji); it cannot be a terminal font. */
  color: boolean;
}

const SFNT_TRUETYPE = 0x00010000;
const SFNT_CFF = 0x4f54544f; // 'OTTO'
const SFNT_TRUE = 0x74727565; // 'true'
const SFNT_COLLECTION = 0x74746366; // 'ttcf'
const COLOR_TABLE_TAGS = new Set([0x434f4c52, 0x43424454, 0x73626978, 0x53564720]); // COLR, CBDT, sbix, SVG

/**
 * Read the OpenType family and subfamily names, and whether the face draws in color. Handles
 * bare sfnt files and the first face of a collection; a WOFF/WOFF2 file (compressed) is not
 * parsed — the file name names it instead.
 */
function readSfntNames(buffer: ArrayBuffer): SfntNames {
  const none: SfntNames = { family: null, subfamily: null, color: false };
  if (buffer.byteLength < 12) return none;
  const view = new DataView(buffer);
  let base = 0;
  if (view.getUint32(0, false) === SFNT_COLLECTION) {
    if (buffer.byteLength < 16) return none;
    base = view.getUint32(12, false);
  }
  if (base + 12 > buffer.byteLength) return none;
  const signature = view.getUint32(base, false);
  if (signature !== SFNT_TRUETYPE && signature !== SFNT_CFF && signature !== SFNT_TRUE) return none;

  const tableCount = view.getUint16(base + 4, false);
  if (tableCount > (buffer.byteLength - base - 12) / 16) return none;

  let nameTable = -1;
  let nameLength = 0;
  let color = false;
  for (let i = 0; i < tableCount; i++) {
    const record = base + 12 + i * 16;
    const tag = view.getUint32(record, false);
    const offset = view.getUint32(record + 8, false);
    const length = view.getUint32(record + 12, false);
    if (offset > buffer.byteLength || length > buffer.byteLength - offset) continue;
    if (tag === 0x6e616d65) { // 'name'
      nameTable = offset;
      nameLength = length;
    }
    if (COLOR_TABLE_TAGS.has(tag)) color = true;
  }
  if (nameTable < 0 || nameLength < 6) return { family: null, subfamily: null, color };

  const nameCount = view.getUint16(nameTable + 2, false);
  if (6 + nameCount * 12 > nameLength) return { family: null, subfamily: null, color };
  const stringOffset = nameTable + view.getUint16(nameTable + 4, false);
  const candidates: { id: number; platform: number; language: number; offset: number; length: number }[] = [];
  for (let i = 0; i < nameCount; i++) {
    const record = nameTable + 6 + i * 12;
    const platform = view.getUint16(record, false);
    const language = view.getUint16(record + 4, false);
    const id = view.getUint16(record + 6, false);
    const length = view.getUint16(record + 8, false);
    const offset = stringOffset + view.getUint16(record + 10, false);
    if (id !== 1 && id !== 2 && id !== 16 && id !== 17) continue;
    if (length > 512 || offset > nameTable + nameLength || length > nameTable + nameLength - offset) {
      continue;
    }
    candidates.push({ id, platform, language, offset, length });
  }

  const decode = (candidate: (typeof candidates)[number]): string | null => {
    const bytes = new Uint8Array(buffer, candidate.offset, candidate.length);
    let text: string;
    if (candidate.platform === 0 || candidate.platform === 3) {
      text = new TextDecoder('utf-16be').decode(bytes);
    } else if (candidate.platform === 1) {
      text = String.fromCharCode(...bytes);
    } else {
      return null;
    }
    const cleaned = text.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return cleaned.length > 0 && cleaned.length <= 64 ? cleaned : null;
  };

  // Typographic family/subfamily first, then the legacy ids; English Windows names first.
  const pick = (ids: number[]): string | null => {
    let best: { score: number; text: string } | null = null;
    for (const candidate of candidates) {
      if (!ids.includes(candidate.id)) continue;
      const text = decode(candidate);
      if (!text) continue;
      const score =
        (candidate.id === ids[0] ? 4 : 0) +
        (candidate.platform === 3 && candidate.language === 0x0409 ? 2 : 0) +
        (candidate.platform === 0 ? 1 : 0);
      if (!best || score > best.score) best = { score, text };
    }
    return best?.text ?? null;
  };

  return { family: pick([16, 1]), subfamily: pick([17, 2]), color };
}

function fontDescriptors(subfamily: string | null): FontFaceDescriptors {
  const lower = (subfamily ?? '').toLowerCase();
  const weight = /black|heavy/.test(lower)
    ? '900'
    : /extrabold|ultrabold/.test(lower)
      ? '800'
      : /semibold|demibold/.test(lower)
        ? '600'
        : /bold/.test(lower)
          ? '700'
          : /medium/.test(lower)
            ? '500'
            : /light/.test(lower)
              ? '300'
              : /thin|hairline/.test(lower)
                ? '100'
                : '400';
  const style = /italic|oblique/.test(lower) ? 'italic' : 'normal';
  return { weight, style };
}

/**
 * Import a font the person picked from this device: the file's bytes become a `FontFace` in
 * this document (no network), and the returned family joins the font list. Imported faces
 * last for this page only; `dispose()` (or `releaseImportedFonts()`) removes them from
 * `document.fonts` and the registry, and they are released when the page goes away.
 */
export async function importFontFile(file: File): Promise<{ family: FontFamily; dispose: () => void }> {
  const source = await file.arrayBuffer();
  const names = readSfntNames(source);
  if (names.color) {
    throw new Error('색상(이모지) 글꼴은 터미널 글꼴로 사용할 수 없습니다');
  }

  const seq = ++importSeq;
  const token = `velo-import-${seq}`;
  const face = new FontFace(token, source, fontDescriptors(names.subfamily));
  document.fonts.add(face);
  try {
    await face.load();
  } catch {
    document.fonts.delete(face);
    throw new Error('글꼴 파일을 읽을 수 없습니다');
  }

  const id = `import:${seq}`;
  const label = names.family ?? (file.name.replace(/\.[^.]+$/, '') || '가져온 글꼴');
  const stack = `"${token}", ${GENERIC_MONO_STACK}`;
  importedById.set(id, { id, label, stack, face, source });

  return {
    family: { id, label, stack },
    dispose: () => disposeImportedFont(id),
  };
}

/** Remove one imported face from the document and the font list. Unknown ids are ignored. */
export function disposeImportedFont(id: string): void {
  const imported = importedById.get(id);
  if (!imported) return;
  document.fonts.delete(imported.face);
  importedById.delete(id);
}

/** Release every face this page imported; also runs on `pagehide`. */
export function releaseImportedFonts(): void {
  for (const imported of importedById.values()) document.fonts.delete(imported.face);
  importedById.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', releaseImportedFonts);
}

// --- Settings storage --------------------------------------------------------------------

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Private mode may refuse storage; defaults still apply.
    return null;
  }
}

function writeKey(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The setting still applies to this page; only persistence is lost.
  }
}

/** Clamp a font size to what the canvas can lay out, rounding to whole pixels. */
export function clampFontSize(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_FONT_SIZE;
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(px)));
}

/** Parse a saved cursor shape, with block as the default (Android's `CursorStyle.parse`). */
export function parseCursorStyle(value: string | null | undefined): CursorStyle {
  return value === 'bar' || value === 'underline' || value === 'block' ? value : 'block';
}

function parseBool(value: string | null, fallback: boolean): boolean {
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  return fallback;
}

/** The saved appearance, sanitized and with defaults for anything missing or invalid. */
export function loadAppearance(): AppearanceSettings {
  const savedFamily = readKey(STORAGE_KEYS.fontFamily);
  const family =
    savedFamily && (bundledById.has(savedFamily) || importedById.has(savedFamily))
      ? savedFamily
      : DEFAULT_FONT_FAMILY_ID;
  return {
    fontFamily: family,
    fontSizePx: clampFontSize(Number(readKey(STORAGE_KEYS.fontSizePx) ?? DEFAULT_FONT_SIZE)),
    cursorStyle: parseCursorStyle(readKey(STORAGE_KEYS.cursorStyle)),
    forceCursorStyle: parseBool(readKey(STORAGE_KEYS.forceCursorStyle), false),
    textContrast: parseBool(readKey(STORAGE_KEYS.textContrast), true),
  };
}

type AppearanceListener = (settings: AppearanceSettings) => void;
const listeners = new Set<AppearanceListener>();

function emit(settings: AppearanceSettings): void {
  for (const listener of listeners) {
    try {
      listener(settings);
    } catch (error) {
      console.error('velo-web: appearance listener failed', error);
    }
  }
}

/**
 * Save a change and notify every listener so the open panes redraw with it. A family id must
 * be one this page offers: a stale saved value is dropped to the default instead of kept.
 */
export function saveAppearance(patch: Partial<AppearanceSettings>): AppearanceSettings {
  const next: AppearanceSettings = {
    ...loadAppearance(),
    ...patch,
  };
  next.fontSizePx = clampFontSize(next.fontSizePx);
  next.cursorStyle = parseCursorStyle(next.cursorStyle);
  const known = bundledById.has(next.fontFamily) || importedById.has(next.fontFamily);
  next.fontFamily = known ? next.fontFamily : DEFAULT_FONT_FAMILY_ID;
  next.forceCursorStyle = next.forceCursorStyle === true;
  next.textContrast = next.textContrast !== false;

  writeKey(STORAGE_KEYS.fontFamily, next.fontFamily);
  writeKey(STORAGE_KEYS.fontSizePx, String(next.fontSizePx));
  writeKey(STORAGE_KEYS.cursorStyle, next.cursorStyle);
  writeKey(STORAGE_KEYS.forceCursorStyle, next.forceCursorStyle ? '1' : '0');
  writeKey(STORAGE_KEYS.textContrast, next.textContrast ? '1' : '0');

  emit(next);
  return next;
}

/**
 * Subscribe to appearance changes. The listener runs once with the current settings (so a
 * pane can apply them on creation) and again after every `saveAppearance` or
 * `refreshAppearance`; the returned function unsubscribes.
 */
export function onAppearanceChange(listener: AppearanceListener): () => void {
  listeners.add(listener);
  listener(loadAppearance());
  return () => {
    listeners.delete(listener);
  };
}

/** Re-read storage and notify listeners — for a value another module wrote directly. */
export function refreshAppearance(): AppearanceSettings {
  const settings = loadAppearance();
  emit(settings);
  return settings;
}

// --- Applying cursor and contrast --------------------------------------------------------

/** The ABI's cursor shape code for a setting: bar 0, block 1, underline 2 (as render.ts reads). */
export function cursorShapeFor(style: CursorStyle): number {
  switch (style) {
    case 'bar':
      return 0;
    case 'underline':
      return 2;
    default:
      return 1;
  }
}

/**
 * The shape to draw for a frame. Force style always wins. Without it a program's bar,
 * underline or hollow request wins; block (1) is both the core's explicit shape and what it
 * reports when a program asks for none, so a saved non-block choice replaces it.
 */
export function effectiveCursorShape(
  programShape: number | null | undefined,
  settings: AppearanceSettings,
): number {
  const chosen = cursorShapeFor(settings.cursorStyle);
  if (settings.forceCursorStyle) return chosen;
  if (programShape === null || programShape === undefined || programShape < 0 || programShape > 3) {
    return chosen;
  }
  if (programShape === 1 && settings.cursorStyle !== 'block') return chosen;
  return programShape;
}

function channel(value: number, shift: number): number {
  return ((value >> shift) & 0xff) / 255;
}

function linear(value: number): number {
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of an `0xRRGGBB` color. */
export function relativeLuminance(color: number): number {
  return (
    0.2126 * linear(channel(color, 16)) +
    0.7152 * linear(channel(color, 8)) +
    0.0722 * linear(channel(color, 0))
  );
}

/** WCAG contrast ratio of two `0xRRGGBB` colors, 1..21. */
export function contrastRatio(a: number, b: number): number {
  const light = relativeLuminance(a);
  const dark = relativeLuminance(b);
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
}

function mix(from: number, to: number, amount: number): number {
  const blend = (shift: number): number => {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    return Math.round(a + (b - a) * amount) & 0xff;
  };
  return (blend(16) << 16) | (blend(8) << 8) | blend(0);
}

/**
 * A text color that reads against its background: with contrast improvement on, a color
 * below the WCAG AA ratio (4.5) is blended toward white or black — whichever side the
 * background is not — until it passes. Off, or already readable, the color is unchanged.
 */
export function readableTextColor(fg: number, bg: number, enabled: boolean): number {
  if (!enabled || contrastRatio(fg, bg) >= 4.5) return fg;
  const target =
    contrastRatio(0xffffff, bg) >= contrastRatio(0x000000, bg) ? 0xffffff : 0x000000;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 16; i++) {
    const middle = (low + high) / 2;
    if (contrastRatio(mix(fg, target, middle), bg) >= 4.5) high = middle;
    else low = middle;
  }
  return mix(fg, target, high);
}
