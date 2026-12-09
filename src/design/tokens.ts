//! Velo's design tokens: the values of Velo for Android's dark theme.
//!
//! Extracted from the Android build's Compose theme — `Tokens.kt` (colours) and `Metrics.kt`
//! (radii, spacing, sizes, type) under
//! `app/src/main/java/io/github/yhzion/velo/ui/theme/` in velo-android. Lengths are the redesign
//! board values, which the theme gives at the Medium UI size; the web client draws one CSS pixel
//! per board dp. Android's Large size is these values times 1/0.85 and Small times 0.72/0.85, so
//! the web shell keeps the board's density instead of scaling a token (AGENTS.md, "Design
//! fidelity": 1 px borders, 11–13 px chrome text, 240 dp sidebar).
//!
//! `src/style.css` repeats the colours, spacing, radii, borders and shell type as `--v-*` custom
//! properties, because CSS cannot import a module; the two must stay in step. Each colour names
//! the Android role and, in Tokens.kt's own terms, the image or redesign board it was read from.

export type HexColor = `#${string}`;

/** One kind of surface and of what is drawn on it (`SurfaceColors` in Tokens.kt). */
export interface SurfaceTokens {
  /** The fill of the area itself. */
  readonly surface: HexColor;
  /** Body text and the icons that go with it. */
  readonly text: HexColor;
  /** Captions, section headers, placeholders and icons that are not the subject of their row. */
  readonly secondary: HexColor;
  /** Text and icons of something that takes no tap. Not held to a contrast ratio. */
  readonly disabled: HexColor;
  /** The fill of a glass control (a disc, a capsule, a field) on this surface. */
  readonly glass: HexColor;
  /** The light edge of a glass control: one line along its rim. */
  readonly glassEdge: HexColor;
  /** The glyph or label inside a glass control. */
  readonly onGlass: HexColor;
  /** The cell of a glass capsule that is selected or switched on. */
  readonly glassSelected: HexColor;
  /** The pill behind the selected row. */
  readonly selected: HexColor;
  /** A hairline between rows or groups. */
  readonly divider: HexColor;
  /** "This one is active": a switched-on toggle, an armed key, the working mark, a link. */
  readonly accent: HexColor;
  /** Text and glyphs on an accent fill. */
  readonly onAccent: HexColor;
  /** Connected, running, finished. */
  readonly ok: HexColor;
  /** Connecting, starting, waiting for the user. */
  readonly warning: HexColor;
  /** Failed or not connected; a destructive action as a mark, an outline or a fill. */
  readonly danger: HexColor;
  /** A destructive action and an error, as text. */
  readonly dangerText: HexColor;
  /** Text on a danger fill (a destructive confirm button). */
  readonly onDanger: HexColor;
}

/**
 * The overview backdrop and the gutters between panes. Black in both appearances (L09, L20);
 * the overview shows no secondary text, so its secondary is the sidebar's.
 */
export const backdrop = {
  surface: '#000000',
  text: '#FFFFFF',
  secondary: '#8C8F94',
  disabled: '#5F6064',
  glass: '#777777',
  glassEdge: '#7A7A7A',
  onGlass: '#2E2E2E',
  glassSelected: '#9A9A9A',
  selected: '#131313',
  divider: '#2B2C30',
  accent: '#63A2F6',
  onAccent: '#000000',
  ok: '#30D158',
  warning: '#FF9F0A',
  danger: '#FF453A',
  dangerText: '#FF6B61',
  onDanger: '#000000',
} as const satisfies SurfaceTokens;

/** The sidebar and its search field. Near-black in both appearances (D12). */
export const sidebar = {
  surface: '#0B0C11',
  text: '#F3F4F9',
  secondary: '#8C8F94',
  disabled: '#5F6064',
  glass: '#24262B',
  glassEdge: '#383C42',
  onGlass: '#F3F4F9',
  glassSelected: '#3A3D44',
  selected: '#191A1F',
  divider: '#2B2C30',
  accent: '#63A2F6',
  onAccent: '#0B0C11',
  ok: '#30D158',
  warning: '#FF9F0A',
  danger: '#FF453A',
  dangerText: '#FF6B61',
  onDanger: '#0B0C11',
} as const satisfies SurfaceTokens;

/** Chrome beside the panes: the pane header, the key bar, the rail, the full screens (D12, PK). */
export const chrome = {
  surface: '#0F1015',
  text: '#F5F8FE',
  secondary: '#8C8F94',
  disabled: '#5F6064',
  glass: '#25282F',
  glassEdge: '#424348',
  onGlass: '#F5F8FE',
  glassSelected: '#3A3D44',
  selected: '#1D1E23',
  divider: '#2B2C30',
  accent: '#7FA6F5',
  onAccent: '#0B0C11',
  ok: '#30D158',
  warning: '#FF9F0A',
  danger: '#FF453A',
  dangerText: '#FF6B61',
  onDanger: '#0B0C11',
} as const satisfies SurfaceTokens;

/** Surfaces that open over the panes: menus, dialogs, popovers, the command palette (AK). */
export const overlay = {
  surface: '#2E323E',
  text: '#FCFEFF',
  secondary: '#C2C3C9',
  disabled: '#8B8E98',
  glass: '#393D49',
  glassEdge: '#727588',
  onGlass: '#FCFEFF',
  glassSelected: '#4A4D5C',
  selected: '#4A4E59',
  divider: '#444854',
  accent: '#7FA6F5',
  onAccent: '#0B0C11',
  ok: '#30D158',
  warning: '#FF9F0A',
  danger: '#FF9994',
  dangerText: '#FF9994',
  onDanger: '#0B0C11',
} as const satisfies SurfaceTokens;

/** Settings: chrome's fill with the sidebar's controls (redesign, Tokens board). */
export const sheet = {
  surface: '#0F1015',
  text: '#F3F4F9',
  secondary: '#8C8F94',
  disabled: '#5F6064',
  glass: '#24262B',
  glassEdge: '#383C42',
  onGlass: '#F3F4F9',
  glassSelected: '#3A3D44',
  selected: '#1D1E23',
  divider: '#2B2C30',
  accent: '#63A2F6',
  onAccent: '#0B0C11',
  ok: '#30D158',
  warning: '#FF9F0A',
  danger: '#FF453A',
  dangerText: '#FF6B61',
  onDanger: '#0B0C11',
} as const satisfies SurfaceTokens;

/** A card that stands out of the sheet or the start screen (redesign: "raised"). */
export const raised = '#15171D';

/** A paragraph inside a card or a dialog: between text and secondary ("textOnRaised"). */
export const textOnRaised = '#C2C3C9';

/** The edge of the pane that takes the keys: chrome's accent at 70 % (0xB37FA6F5). */
export const paneFocus = 'rgba(127, 166, 245, 0.7)';

/** Laid over everything behind an open overlay: black at 45 %. */
export const scrim = 'rgba(0, 0, 0, 0.45)';

/** The dark palette the app draws, whichever appearance the device has. */
export const colors = {
  backdrop,
  sidebar,
  chrome,
  overlay,
  sheet,
  raised,
  textOnRaised,
  paneFocus,
  scrim,
} as const;

/**
 * The spacing steps of the redesign: 4, 8, 12, 16, 20 and 24 only (Tokens board).
 * `s4` is 4 dp at the Medium size, and so on.
 */
export const space = {
  s4: 4,
  s8: 8,
  s12: 12,
  s16: 16,
  s20: 20,
  s24: 24,
} as const;

/** Corner radii (`VeloRadii`). A capsule or a disc has no radius token: its shape is Capsule. */
export const radii = {
  /** A pane card (Tokens board "card", Pane board 16). */
  pane: 16,
  /** A pane card on the folded screen (compact pane style). */
  paneCompact: 12,
  /** A dialog, popover or the palette (Tokens board "dialog"). */
  overlay: 32,
  /** A card on the sheet, or a glass card inside a dialog (Tokens board "card"). */
  card: 16,
  /** A tab tile (Tokens board "tile": 30 × 0.27). */
  tile: 8,
  /** A small badge (Tokens board "badge"). */
  badge: 11,
  /** A group of setting rows (Tokens board "group"). */
  group: 12,
  /** The settings sheet on the unfolded screen (Tokens board "sheet"). */
  sheet: 20,
  /** A button, a field, a segmented track, a menu (Tokens board "pill"). */
  pill: 24,
  /** The category list beside the settings details (Tokens board "nav"). */
  nav: 30,
} as const;

/** Line and control sizes (`VeloSizes`), at the Medium size. */
export const sizes = {
  /** A round glass control and the least touch target. */
  control: 48,
  /** The thickness of a capsule holding several icons: its controls and 2 around them. */
  capsule: 52,
  /** How far a selected cell stays inside its capsule. */
  cellInset: 3,
  /** An icon in a control. */
  icon: 23.8,
  /** An icon beside a header or inside a row. */
  iconSmall: 17,
  /** A row of settings and a list row. */
  row: 60,
  /** A tab's row in the sidebar. */
  tabRow: 56,
  /** A state dot. */
  mark: 8,
  /** The update dot and a tab tile's state dot, each in a ring of the surface. */
  dot: 9,
  /** A tab tile's face in a sidebar row. */
  tabTile: 30,
  /** The search field and a field in a dialog. */
  field: 48,
  /** The sidebar beside the panes. */
  sidebar: 320,
  /** The rail. */
  rail: 60,
  /** The key bar strip in one row. */
  keyBar: 56,
  /** The least width of a key's cap; narrower, and the bar takes two rows or scrolls. */
  key: 36,
  /** A key's icon on its cap. */
  keyIcon: 18,
  /** A key's cap: the least key. */
  keyCap: 44,
  /** Between two caps on the key bar, and between the caps and the strip's edge. */
  keyGap: 6,
  /** Between panes, and between panes and the screen's edge. */
  gap: 8,
  /** Between pane cards and adjacent chrome in the Compact style. */
  gapCompact: 3.4,
  /** Inside an overlay, from its edge to its content. */
  overlayPadding: 13.6,
  /** A menu item's height. */
  menuItem: 48,
  /** The widest a menu grows. */
  menuWidth: 242.25,
  /** The narrowest a menu is. */
  menuMinWidth: 170,
  /** Above the first and under the last item of a menu, around its divider. */
  menuPadding: 6.8,
  /** The widest a dialog grows. */
  dialogWidth: 386,
  /** The command palette's width and tallest height. */
  paletteWidth: 357,
  paletteHeight: 442,
  /** An overlay's distance from the window's edge and from its anchor. */
  overlayMargin: 6.8,
  /** The shadow under an overlay, as an elevation. */
  overlayShadow: 12,
  /** A switch's track. */
  switchWidth: 51,
  switchHeight: 31,
  /** From a switch's track to its knob. */
  switchInset: 2,
  /** A slider's track and knob. */
  sliderTrack: 4,
  sliderKnob: 28,
  /** A tab's offline icon and a tab's caption. */
  statusIcon: 13.6,
  /** The rail's battery gauge and the line of its ring. */
  gauge: 46,
  gaugeStroke: 3.66,
} as const;

/** Weights the type scale uses. */
export const weights = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
} as const;

/** One style of the type scale (`VeloType`): px sizes and line heights at the Medium size. */
export interface TextStyleTokens {
  readonly size: number;
  readonly line: number;
  readonly weight: 400 | 500 | 600 | 700;
  /** Letter spacing in em, where a board sets it. */
  readonly tracking?: number;
}

/**
 * The redesign's type scale (Tokens board), in Roboto at the Medium size. A line is as tall as
 * Roboto's own split (Metrics.kt `robotoLine`): 15 at 13, 19 at 16, 30 at 26.
 */
export const type = {
  /** Row titles, buttons, menu items, a field's text (Tokens board "body"). */
  body: { size: 16, line: 19, weight: 400 },
  /** The same, for a label that stands out: a remote's name, a selected row, a button. */
  bodyStrong: { size: 16, line: 19, weight: 500 },
  /** Section headers of the sidebar's list (Sidebar board: 15, 500). */
  header: { size: 15, line: 18, weight: 500 },
  /** The title of a header: a settings page's, a pane's (Tokens board "header-title"). */
  title: { size: 18, line: 21, weight: 600 },
  /** Second lines, notes and the heading of a settings group (Tokens board "caption"). */
  caption: { size: 13, line: 15, weight: 400 },
  /** The title of a dialog or a card (Tokens board "dialog-title"). */
  overlayTitle: { size: 20, line: 24, weight: 600 },
  /** A cell of a segmented control (Controls board: 15). */
  control: { size: 15, line: 18, weight: 400 },
  /** A row's value and a menu button's choice (Tokens board "value"). */
  value: { size: 15, line: 18, weight: 400 },
  /** A small heading in capitals, such as NEW VERSION (Tokens board "eyebrow"). */
  eyebrow: { size: 12, line: 14, weight: 700, tracking: 0.06 },
  /** A key's word on its cap (Caps board: 11, 0.02 em apart, on that face's own 14 line). */
  key: { size: 11, line: 14, weight: 600, tracking: 0.02 },
  /** The rail's clock (Rail board: 17, 600). */
  clock: { size: 17, line: 22, weight: 600 },
  /** The title of a full screen: Settings (Tokens board "screen-title"). */
  screenTitle: { size: 26, line: 30, weight: 600 },
  /** The title of a page beside the categories on the unfolded screen (Tokens board "page-title"). */
  pageTitle: { size: 22, line: 25, weight: 600 },
  /** The wordmark of the start screen (StartKit board: 38, 600; 44 on the unfolded screen). */
  wordmark: { size: 38, line: 44, weight: 600, tracking: -0.01 },
} as const satisfies Record<string, TextStyleTokens>;

/** The smallest text (Metrics.kt `MinTextSp`): a chrome label never goes below 11 px. */
export const minText = 11;

/**
 * The web shell's dense chrome, mapped onto the board scale: labels at the caption step (13),
 * secondary micro-copy at MinTextSp (11), section headers at the eyebrow step (12), and the
 * pane strip at 12 semibold. The larger board steps (body 16, title 18) belong to lists and
 * dialogs, whose owners size them from `type`.
 */
export const shellType = {
  ui: { size: 13, line: 15, weight: 400 },
  strong: { size: 13, line: 15, weight: 500 },
  micro: { size: 11, line: 13, weight: 400 },
  section: { size: 12, line: 14, weight: 700, tracking: 0.06 },
  title: { size: 12, line: 14, weight: 600 },
} as const satisfies Record<string, TextStyleTokens>;

/** The glass edge, a group's border and a divider (Controls board: 1). */
export const borders = {
  /** The glass edge, a group's border and a divider. */
  edge: 1,
  /** The edge of the pane that takes the keys. */
  focus: 2,
} as const;

/**
 * How controls show a state, from the colours the Android components draw with: a glass control
 * under the pointer takes the selected cell, a selected row the surface's pill, focus the accent.
 * `handle` is the pane move handle's 45 % white pill (PaneHandle.kt `HandleAlpha`).
 */
export const states = {
  hoverFill: chrome.glassSelected,
  pressedFill: chrome.glassSelected,
  selectedFill: chrome.selected,
  disabledText: chrome.disabled,
  focusRing: chrome.accent,
  handle: 'rgba(255, 255, 255, 0.45)',
} as const;

/**
 * Contrast, measured (WCAG 2.x ratios on the Android dark palette): chrome text 17.9 on the
 * chrome surface and 13.9 on its glass; secondary 5.9 / 4.6 / 5.1 on surface / glass / selected;
 * destructive text 6.8 on chrome and 5.3 on glass; accent 7.9 on chrome and 6.1 on glass;
 * onAccent 8.1 on accent; onDanger 5.7 on danger; sidebar text 17.8 and secondary 6.0; overlay
 * text 12.6 and secondary 7.3. The focused pane's edge (accent at 70 %) composites to 4.5 on the
 * black pane. A disabled control is exempt. The tightest text pair is secondary on chrome glass
 * at 4.55, which still clears 4.5.
 */
