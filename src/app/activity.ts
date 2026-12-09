//! Activity: the blocked/failed/working/done state of a terminal block, the read/unread
//! marks the Activity list keeps locally, and the polling budget that keeps both current.
//!
//! The state is the server's, not a guess from screen text: Rex stopped deriving program
//! status from output, so only `com.superlogical.terminal.program_status` records count here
//! (the worst rank wins, as the native core reads them). `com.superlogical.terminal.process`
//! names the foreground program, and `com.superlogical.terminal.format` supplies the screen
//! tail a notification may quote; neither changes the state.
//!
//! The state machine is pure: `reduceActivity` folds facts into an immutable model, and
//! `planActivityPolls` is the only place that decides which polls are due. The caller owns
//! the timer and the control socket; every answer comes back with the request id it was
//! asked under, so a late answer never overwrites a newer one. `ActivityPoller` wires the
//! pieces to an injected clock for callers that want a running loop.

/** What a terminal's programs last reported, or idle when none did. */
export type ActivityState = 'idle' | 'working' | 'blocked' | 'failed' | 'done';

/** Why a blocked program waits, when it says (OSC 7501 `kind`). */
export type ActivityBlocker = 'permission' | 'question' | 'auth' | null;

export type ActivityPollKind = 'status' | 'process' | 'format';

const BADGE_STATES: Readonly<Record<ActivityState, boolean>> = {
  idle: false,
  working: false,
  blocked: true,
  failed: true,
  done: true,
};
const ATTENTION_STATES: Readonly<Record<ActivityState, boolean>> = {
  idle: false,
  working: false,
  blocked: true,
  failed: true,
  done: false,
};

const KNOWN_RECORD_STATES: Readonly<Record<string, boolean>> = {
  idle: true,
  done: true,
  working: true,
  error: true,
  failed: true,
};
const POLL_KINDS: readonly ActivityPollKind[] = ['status', 'process', 'format'];
const POLL_ORDER: Readonly<Record<ActivityPollKind, number>> = { status: 0, process: 1, format: 2 };
const SEEN_LIMIT = 512;
const MANUAL_LIMIT = 256;

/**
 * The state ranks the server's records by: the most urgent wins, and a tie keeps the
 * earliest report time. Unknown states count as idle, as the server asks.
 */
export const ACTIVITY_RANK: Readonly<Record<ActivityState, number>> = {
  idle: 0,
  done: 1,
  working: 2,
  failed: 3,
  blocked: 4,
};

/** The order Activity lists its groups in. Idle blocks join Done only after they report. */
export const ACTIVITY_ORDER: readonly ActivityState[] = ['blocked', 'failed', 'working', 'done'];

/** One record of a `com.superlogical.terminal.program_status` answer. */
export interface ProgramStatusRecord {
  readonly id?: string | null;
  /** `working`, `blocked`, `error`, `done` or `idle`; anything else is idle. */
  readonly state?: string | null;
  /** RFC 3339 by the server's clock. */
  readonly updated_at?: string | null;
  /** How far a working or blocked program says it is, 0 to 100. */
  readonly progress?: number | null;
  /** Why a blocked program waits: `permission`, `question` or `auth`. */
  readonly kind?: string | null;
  readonly app?: string | null;
  readonly effective_app?: string | null;
  readonly title?: string | null;
  /** The report's own words, for the row's capsule or reason well. */
  readonly msg?: string | null;
}

export interface ProcessInfo {
  readonly name?: string | null;
  readonly cwd?: string | null;
  readonly pid?: number | null;
}

/** The shape of a `com.superlogical.terminal.process` answer that activity reads. */
export interface ProcessSnapshot {
  readonly foreground?: ProcessInfo | null;
  readonly child?: ProcessInfo | null;
}

/**
 * A poll answer. `status` carries the whole program-status answer (records), `process`
 * the process answer, and `format` the terminal's text.
 */
export type ActivitySnapshot =
  | { readonly kind: 'status'; readonly blockId: string; readonly records: readonly ProgramStatusRecord[] | null }
  | { readonly kind: 'process'; readonly blockId: string; readonly process: ProcessSnapshot | null }
  | { readonly kind: 'format'; readonly blockId: string; readonly content: string | null };

/** A terminal block as the view that shows it names it. */
export interface ActivityBlockRef {
  readonly blockId: string;
  readonly sessionId: string;
  readonly windowId?: string | null;
  readonly label?: string | null;
}

/** What one terminal block reports, shows, and has been read. */
export interface ActivityBlock {
  readonly blockId: string;
  readonly sessionId: string;
  readonly windowId: string;
  readonly label: string;
  readonly state: ActivityState;
  /** 0 to 100 while working or blocked, when the program said. */
  readonly progress: number | null;
  /** The earliest report time of the state shown, in epoch ms; null when it said none. */
  readonly since: number | null;
  readonly kind: ActivityBlocker;
  /** The shown report's words (`msg`). */
  readonly summary: string;
  /** The root record's title, else the shown record's. */
  readonly reportTitle: string;
  /** The reporting program's identity (`app` or `effective_app`), raw. */
  readonly app: string;
  /** The foreground program's file name, from the process snapshot. */
  readonly program: string;
  readonly cwd: string;
  /** The last lines of the terminal's text, for a notification's body. */
  readonly screenTail: string;
  /** The last non-empty line of that text; the prompt a blocked program shows. */
  readonly prompt: string;
  /** A program waits for the user or failed. */
  readonly attention: boolean;
  /** A blocked/failed/done report has not been read, or the block was marked unread. */
  readonly unread: boolean;
  /** A local reminder (`mark-unread`) that survives new reports until read. */
  readonly manualUnread: boolean;
  /** Whether the last status answer carried a record in a known state (an idle shell carries none). */
  readonly reported: boolean;
  /** The report the shown state came from, for the read receipt. */
  readonly receipt: string | null;
}

/** One poll that is on its way, or waiting its turn. */
export interface ActivityPollSlot {
  readonly kind: ActivityPollKind;
  readonly blockId: string;
  readonly inFlight: { readonly id: number; readonly ticket: number } | null;
  /** Bumped by every fact that wants a fresh answer. */
  readonly wanted: number;
  /** The `wanted` value the last dispatch consumed. */
  readonly consumed: number;
  /** Last dispatch or failed answer, for the slow and retry intervals. */
  readonly lastAt: number;
  /** Consecutive failed answers, for the retry backoff. */
  readonly failures: number;
}

/** How many polls may be on the wire, how often each kind is refreshed, and how soon a failure retries. */
export interface ActivityPollBudget {
  readonly slowIntervalMs: number;
  readonly formatIntervalMs: number;
  readonly retryIntervalMs: number;
  readonly maxInFlight: number;
  readonly maxPerTick: number;
}

export const DEFAULT_POLL_BUDGET: ActivityPollBudget = {
  slowIntervalMs: 20_000,
  formatIntervalMs: 60_000,
  retryIntervalMs: 5_000,
  maxInFlight: 4,
  maxPerTick: 6,
};

/** The immutable document the reducer folds facts into. */
export interface ActivityModel {
  readonly blocks: Readonly<Record<string, ActivityBlock>>;
  /** Read receipts, oldest first, bounded. */
  readonly seen: readonly string[];
  /** Local mark-unread keys, oldest first, bounded. */
  readonly manual: readonly string[];
  /** Blocks a pane currently shows; their reports are read as they arrive. */
  readonly visible: readonly string[];
  readonly slots: Readonly<Record<string, ActivityPollSlot>>;
  readonly unsupported: Readonly<Record<ActivityPollKind, boolean>>;
  readonly nextRequestId: number;
}

export interface ActivityPollRequest {
  readonly id: number;
  readonly kind: ActivityPollKind;
  readonly sessionId: string;
  readonly blockId: string;
  readonly reason: 'event' | 'slow';
}

export type BlockEventName =
  | 'block_created'
  | 'block_closed'
  | 'process_changed'
  | 'program_status_changed'
  | 'program_status_removed'
  | 'title_changed'
  | 'block_owner_changed';

/** What to read or mark: one block, one tab, or every block of a session. */
export type ActivityTarget =
  | { readonly blockId: string }
  | { readonly sessionId: string; readonly windowId?: string | null };

export type ActivityAction =
  | {
    readonly type: 'sync';
    /** Replaces the blocks of this session; blocks of other sessions stay. */
    readonly sessionId: string;
    readonly blocks: readonly ActivityBlockRef[];
    readonly now: number;
  }
  | {
    readonly type: 'event';
    readonly sessionId: string;
    readonly blockId: string;
    readonly name: BlockEventName;
    readonly windowId?: string | null;
    readonly label?: string | null;
    readonly now: number;
  }
  | { readonly type: 'snapshot'; readonly requestId: number; readonly snapshot: ActivitySnapshot; readonly now: number }
  | { readonly type: 'poll-failed'; readonly requestId: number; readonly code: string; readonly now: number }
  | { readonly type: 'set-visible'; readonly blocks: readonly string[] }
  | { readonly type: 'mark-read'; readonly target: ActivityTarget }
  | { readonly type: 'mark-unread'; readonly target: ActivityTarget };

/** The signals the transition table below is written in. */
export type ActivitySignal =
  | 'create'
  | 'close'
  | 'invalidate'
  | 'report'
  | 'unsupported'
  | 'read'
  | 'unread'
  | 'visible';

/** What a signal makes of a state; `derive` reads the latest report set. */
export type ActivityTransitionResult = ActivityState | 'none' | 'derive' | 'unchanged';

export interface ActivityTransition {
  readonly signal: ActivitySignal;
  readonly from: readonly (ActivityState | 'none')[];
  readonly to: ActivityTransitionResult;
  readonly why: string;
}

const ANY_STATE: readonly (ActivityState | 'none')[] = ['none', 'idle', 'working', 'blocked', 'failed', 'done'];

/**
 * The transition table the reducer encodes. Block events only invalidate a snapshot, so
 * they leave the state until an answer arrives; a report set derives the state by rank; a
 * server without program status leaves the block idle rather than freezing a spinner.
 */
export const ACTIVITY_TRANSITIONS: readonly ActivityTransition[] = [
  {
    signal: 'create',
    from: ['none'],
    to: 'idle',
    why: 'A new terminal is idle until its first report arrives.',
  },
  {
    signal: 'close',
    from: ANY_STATE,
    to: 'none',
    why: 'A closed block leaves the list with its marks.',
  },
  {
    signal: 'invalidate',
    from: ANY_STATE,
    to: 'unchanged',
    why: 'A block event asks for a fresh answer; it never guesses the next state.',
  },
  {
    signal: 'report',
    from: ANY_STATE,
    to: 'derive',
    why: 'The worst-ranked record of the answer is the state.',
  },
  {
    signal: 'unsupported',
    from: ANY_STATE,
    to: 'idle',
    why: 'A server without program status has no report to show.',
  },
  {
    signal: 'read',
    from: ANY_STATE,
    to: 'unchanged',
    why: 'Marking read changes only unread.',
  },
  {
    signal: 'unread',
    from: ANY_STATE,
    to: 'unchanged',
    why: 'Marking unread changes only unread.',
  },
  {
    signal: 'visible',
    from: ANY_STATE,
    to: 'unchanged',
    why: 'Showing a pane reads its reports; it does not change them.',
  },
];

/** The row of {@link ACTIVITY_TRANSITIONS} that applies, or `unchanged` when none does. */
export function transitionActivity(
  from: ActivityState | 'none',
  signal: ActivitySignal,
): ActivityTransitionResult {
  for (const transition of ACTIVITY_TRANSITIONS) {
    if (transition.signal === signal && transition.from.includes(from)) return transition.to;
  }
  return 'unchanged';
}

/** What a program-status answer says, after ranking its records. */
export interface DerivedActivity {
  readonly state: ActivityState;
  readonly since: number | null;
  readonly progress: number | null;
  readonly kind: ActivityBlocker;
  readonly summary: string;
  readonly reportTitle: string;
  readonly app: string;
  readonly recordId: string;
  readonly updatedAt: string | null;
}

const RFC3339 =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/;

/** The server's RFC 3339 time as epoch milliseconds; null when it is not a time. */
export function parseActivityTime(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = RFC3339.exec(text);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction, zulu, sign, zoneHour, zoneMinute] = match;
  const mo = Number(month);
  const d = Number(day);
  const h = Number(hour);
  const mi = Number(minute);
  const s = Number(second);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  let ms = Date.UTC(
    Number(year),
    mo - 1,
    d,
    h,
    mi,
    s,
    fraction ? Number(fraction.padEnd(3, '0').slice(0, 3)) : 0,
  );
  if (!zulu) {
    const offset = (Number(zoneHour) * 60 + Number(zoneMinute)) * 60_000;
    ms -= (sign === '-' ? -1 : 1) * offset;
  }
  return Number.isFinite(ms) ? ms : null;
}

function stateOf(raw: string | null | undefined): ActivityState {
  switch (raw) {
    case 'working':
      return 'working';
    case 'blocked':
      return 'blocked';
    case 'error':
    case 'failed':
      return 'failed';
    case 'done':
      return 'done';
    default:
      return 'idle';
  }
}

function blockerOf(raw: string | null | undefined): ActivityBlocker {
  switch (raw) {
    case 'permission':
      return 'permission';
    case 'question':
      return 'question';
    case 'auth':
      return 'auth';
    default:
      return null;
  }
}

/** A share past 100 is a whole one; a missing or negative share says nothing. */
function percentOf(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.trunc(value), 100);
}

/**
 * The state a program-status answer shows: the highest-ranked record's state, the earliest
 * report time among records in that state, and that record's progress, kind and words.
 * Records that say nothing (idle or unknown) supply no state.
 */
export function deriveActivity(records: readonly ProgramStatusRecord[] | null): DerivedActivity {
  const list = records ?? [];
  let root: ProgramStatusRecord | null = null;
  let state: ActivityState = 'idle';
  let selected: ProgramStatusRecord | null = null;
  let progress: number | null = null;
  for (const record of list) {
    if (!record.id) root = record;
    const recordState = stateOf(record.state);
    if (recordState === 'idle' || ACTIVITY_RANK[recordState] < ACTIVITY_RANK[state]) continue;
    if (recordState !== state) {
      state = recordState;
      selected = record;
      progress = null;
    } else if (selected === null) {
      selected = record;
    }
  }

  let since: number | null = null;
  if (state !== 'idle') {
    for (const record of list) {
      if (stateOf(record.state) !== state) continue;
      const at = parseActivityTime(record.updated_at);
      if (at !== null && (since === null || at < since)) since = at;
    }
    // The record shown is the one reported longest ago; its own progress wins, and a
    // record that does not report progress falls back to the first one that does.
    let firstProgress: number | null = null;
    let shown: ProgramStatusRecord | null = null;
    for (const record of list) {
      if (stateOf(record.state) !== state) continue;
      if (firstProgress === null) firstProgress = percentOf(record.progress);
      if (shown === null) {
        const at = parseActivityTime(record.updated_at);
        if (since === null || at === since) shown = record;
      }
    }
    selected = shown ?? selected;
    if (state === 'working' || state === 'blocked') {
      progress = percentOf(selected?.progress) ?? firstProgress;
    }
  }

  if (state === 'idle') selected = list.find((record) => record.state === 'idle') ?? null;

  const rootApp = (root?.app ?? '') || (root?.effective_app ?? '');
  const selectedApp = (selected?.app ?? '') || (selected?.effective_app ?? '');
  return {
    state,
    since,
    progress,
    kind: state === 'blocked' ? blockerOf(selected?.kind) : null,
    summary: (selected?.msg ?? '') || (root?.msg ?? ''),
    reportTitle: (root?.title ?? '') || (selected?.title ?? ''),
    app: rootApp || selectedApp,
    recordId: selected?.id ?? '',
    updatedAt: selected?.updated_at ?? null,
  };
}

function tailLines(text: string, max: number): string {
  if (text === '') return '';
  const lines = text.split('\n');
  return lines.slice(Math.max(0, lines.length - max)).join('\n').slice(-4000);
}

function promptLine(text: string): string {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].replace(/\s+$/, '');
    if (line !== '') return line.slice(-240);
  }
  return '';
}

function receiptKey(blockId: string, derived: DerivedActivity): string | null {
  if (!BADGE_STATES[derived.state]) return null;
  return [blockId, derived.recordId, derived.state, derived.updatedAt ?? ''].join('\u0000');
}

function slotKey(kind: ActivityPollKind, blockId: string): string {
  return `${kind}\u0000${blockId}`;
}

function slotFor(blockId: string, kind: ActivityPollKind, now: number): ActivityPollSlot {
  return {
    kind,
    blockId,
    inFlight: null,
    wanted: kind === 'format' ? 0 : 1,
    consumed: 0,
    lastAt: kind === 'format' ? now : 0,
    failures: 0,
  };
}

function markKey(target: ActivityTarget): string {
  if ('blockId' in target) return `b:${target.blockId}`;
  if (target.windowId === undefined || target.windowId === null) return `s:${target.sessionId}`;
  return `t:${target.sessionId}\u0000${target.windowId}`;
}

function manualMatches(block: ActivityBlock, manual: readonly string[]): boolean {
  if (manual.length === 0) return false;
  return (
    manual.includes(`b:${block.blockId}`) ||
    manual.includes(`t:${block.sessionId}\u0000${block.windowId}`) ||
    manual.includes(`s:${block.sessionId}`)
  );
}

function resolveTarget(model: ActivityModel, target: ActivityTarget): ActivityBlock[] {
  if ('blockId' in target) {
    const block = model.blocks[target.blockId];
    return block ? [block] : [];
  }
  const blocks = Object.values(model.blocks).filter((block) => block.sessionId === target.sessionId);
  if (target.windowId === undefined || target.windowId === null) return blocks;
  return blocks.filter((block) => block.windowId === target.windowId);
}

function remember(seen: readonly string[], key: string): readonly string[] {
  if (seen.includes(key)) return seen;
  const next = seen.length >= SEEN_LIMIT ? seen.slice(seen.length - SEEN_LIMIT + 1) : seen.slice();
  next.push(key);
  return next;
}

function rememberManual(manual: readonly string[], key: string): readonly string[] {
  if (manual.includes(key)) return manual;
  const next = manual.length >= MANUAL_LIMIT ? manual.slice(manual.length - MANUAL_LIMIT + 1) : manual.slice();
  next.push(key);
  return next;
}

function sameBlock(a: ActivityBlock, b: ActivityBlock): boolean {
  return (
    a.blockId === b.blockId &&
    a.sessionId === b.sessionId &&
    a.windowId === b.windowId &&
    a.label === b.label &&
    a.state === b.state &&
    a.progress === b.progress &&
    a.since === b.since &&
    a.kind === b.kind &&
    a.summary === b.summary &&
    a.reportTitle === b.reportTitle &&
    a.app === b.app &&
    a.program === b.program &&
    a.cwd === b.cwd &&
    a.screenTail === b.screenTail &&
    a.prompt === b.prompt &&
    a.attention === b.attention &&
    a.unread === b.unread &&
    a.manualUnread === b.manualUnread &&
    a.reported === b.reported &&
    a.receipt === b.receipt
  );
}

function withBlock(model: ActivityModel, block: ActivityBlock): ActivityModel {
  const existing = model.blocks[block.blockId];
  if (existing && sameBlock(existing, block)) return model;
  return { ...model, blocks: { ...model.blocks, [block.blockId]: block } };
}

function recomputeUnread(model: ActivityModel): ActivityModel {
  let changed = false;
  const blocks: Record<string, ActivityBlock> = { ...model.blocks };
  for (const [blockId, block] of Object.entries(model.blocks)) {
    const manualUnread = manualMatches(block, model.manual);
    const unread = manualUnread || (block.receipt !== null && !model.seen.includes(block.receipt));
    if (manualUnread !== block.manualUnread || unread !== block.unread) {
      blocks[blockId] = { ...block, manualUnread, unread };
      changed = true;
    }
  }
  return changed ? { ...model, blocks } : model;
}

function addBlock(model: ActivityModel, ref: ActivityBlockRef, now: number): ActivityModel {
  if (!ref.blockId) return model;
  if (model.blocks[ref.blockId]) return model;
  const block: ActivityBlock = {
    blockId: ref.blockId,
    sessionId: ref.sessionId,
    windowId: ref.windowId ?? '',
    label: ref.label ?? '',
    state: 'idle',
    progress: null,
    since: null,
    kind: null,
    summary: '',
    reportTitle: '',
    app: '',
    program: '',
    cwd: '',
    screenTail: '',
    prompt: '',
    attention: false,
    unread: false,
    manualUnread: false,
    reported: false,
    receipt: null,
  };
  const slots = { ...model.slots };
  for (const kind of POLL_KINDS) slots[slotKey(kind, ref.blockId)] = slotFor(ref.blockId, kind, now);
  return { ...model, blocks: { ...model.blocks, [ref.blockId]: block }, slots };
}

function removeBlock(model: ActivityModel, blockId: string): ActivityModel {
  if (!model.blocks[blockId]) return model;
  const blocks = { ...model.blocks };
  delete blocks[blockId];
  const slots = { ...model.slots };
  let slotsChanged = false;
  for (const kind of POLL_KINDS) {
    const key = slotKey(kind, blockId);
    if (key in slots) {
      delete slots[key];
      slotsChanged = true;
    }
  }
  const manual = model.manual.filter((key) => key !== `b:${blockId}`);
  const visible = model.visible.filter((id) => id !== blockId);
  return {
    ...model,
    blocks,
    slots: slotsChanged ? slots : model.slots,
    manual: manual.length === model.manual.length ? model.manual : manual,
    visible: visible.length === model.visible.length ? model.visible : visible,
  };
}

function bumpSlot(model: ActivityModel, kind: ActivityPollKind, blockId: string): ActivityModel {
  if (model.unsupported[kind]) return model;
  const key = slotKey(kind, blockId);
  const slot = model.slots[key];
  if (!slot) return model;
  return { ...model, slots: { ...model.slots, [key]: { ...slot, wanted: slot.wanted + 1 } } };
}

function applyStatus(
  model: ActivityModel,
  block: ActivityBlock,
  records: readonly ProgramStatusRecord[] | null,
): ActivityModel {
  const target = transitionActivity(block.state, 'report');
  if (target !== 'derive') return model;
  const derived = deriveActivity(records);
  const receipt = receiptKey(block.blockId, derived);
  let seen = model.seen;
  if (receipt !== null && model.visible.includes(block.blockId)) seen = remember(seen, receipt);
  const manualUnread = manualMatches(block, model.manual);
  const unread = manualUnread || (receipt !== null && !seen.includes(receipt));
  const next: ActivityBlock = {
    ...block,
    state: derived.state,
    progress: derived.progress,
    since: derived.since,
    kind: derived.kind,
    summary: derived.summary,
    reportTitle: derived.reportTitle,
    app: derived.app,
    receipt,
    reported: (records ?? []).some((record) => KNOWN_RECORD_STATES[record.state ?? ''] === true),
    attention: ATTENTION_STATES[derived.state],
    manualUnread,
    unread,
  };
  let result: ActivityModel = seen === model.seen ? model : { ...model, seen };
  result = withBlock(result, next);
  if (derived.state === 'blocked' && block.state !== 'blocked') {
    result = bumpSlot(result, 'format', block.blockId);
  }
  return result;
}

function applyProcess(
  model: ActivityModel,
  block: ActivityBlock,
  process: ProcessSnapshot | null,
): ActivityModel {
  const foreground = process?.foreground ?? null;
  const child = process?.child ?? null;
  const name = (foreground?.name ?? '') || (child?.name ?? '');
  const at = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  const program = at >= 0 ? name.slice(at + 1) : name;
  const cwd = (foreground?.cwd ?? '') || (child?.cwd ?? '');
  return withBlock(model, { ...block, program, cwd });
}

function applyFormat(
  model: ActivityModel,
  block: ActivityBlock,
  content: string | null,
): ActivityModel {
  const text = content ?? '';
  return withBlock(model, {
    ...block,
    screenTail: tailLines(text, 8),
    prompt: promptLine(text),
  });
}

function findInFlight(
  model: ActivityModel,
  requestId: number,
): { key: string; slot: ActivityPollSlot } | null {
  for (const [key, slot] of Object.entries(model.slots)) {
    if (slot.inFlight?.id === requestId) return { key, slot };
  }
  return null;
}

function applySnapshot(
  model: ActivityModel,
  requestId: number,
  snapshot: ActivitySnapshot,
  now: number,
): ActivityModel {
  const found = findInFlight(model, requestId);
  if (!found) return model;
  const { key, slot } = found;
  if (slot.kind !== snapshot.kind || slot.blockId !== snapshot.blockId) return model;
  const block = model.blocks[slot.blockId];
  if (!block) return model;
  const settled = { ...slot, inFlight: null, failures: 0, lastAt: now };
  let result: ActivityModel = { ...model, slots: { ...model.slots, [key]: settled } };
  switch (snapshot.kind) {
    case 'status':
      result = applyStatus(result, block, snapshot.records);
      break;
    case 'process':
      result = applyProcess(result, block, snapshot.process);
      break;
    case 'format':
      result = applyFormat(result, block, snapshot.content);
      break;
  }
  return result;
}

const UNSUPPORTED_CODES: Readonly<Record<string, boolean>> = {
  method_not_found: true,
  revision_too_low: true,
  unknown_method: true,
};

function applyPollFailure(
  model: ActivityModel,
  requestId: number,
  code: string,
  now: number,
): ActivityModel {
  const found = findInFlight(model, requestId);
  if (!found) return model;
  const { key, slot } = found;
  const settled: ActivityPollSlot = {
    ...slot,
    inFlight: null,
    failures: slot.failures + 1,
    lastAt: now,
  };
  let result: ActivityModel = { ...model, slots: { ...model.slots, [key]: settled } };
  if (UNSUPPORTED_CODES[code]) {
    result = { ...result, unsupported: { ...result.unsupported, [slot.kind]: true } };
    if (slot.kind === 'status') {
      const block = result.blocks[slot.blockId];
      if (block) {
        const manualUnread = manualMatches(block, result.manual);
        result = withBlock(result, {
          ...block,
          state: 'idle',
          progress: null,
          since: null,
          kind: null,
          summary: '',
          reportTitle: '',
          app: '',
          receipt: null,
          reported: false,
          attention: false,
          manualUnread,
          unread: manualUnread,
        });
      }
    }
  }
  return result;
}

function applySync(
  model: ActivityModel,
  sessionId: string,
  refs: readonly ActivityBlockRef[],
  now: number,
): ActivityModel {
  let result = model;
  const present = new Set<string>();
  for (const ref of refs) {
    if (!ref.blockId) continue;
    present.add(ref.blockId);
    const existing = result.blocks[ref.blockId];
    if (!existing) {
      result = addBlock(result, ref, now);
      continue;
    }
    const session = ref.sessionId || existing.sessionId;
    const windowId = ref.windowId ?? existing.windowId;
    const label = ref.label ?? existing.label;
    if (session !== existing.sessionId || windowId !== existing.windowId || label !== existing.label) {
      result = withBlock(result, { ...existing, sessionId: session, windowId, label });
    }
  }
  for (const [blockId, block] of Object.entries(result.blocks)) {
    if (block.sessionId === sessionId && !present.has(blockId)) result = removeBlock(result, blockId);
  }
  return result;
}

function applyEvent(
  model: ActivityModel,
  sessionId: string,
  blockId: string,
  name: BlockEventName,
  now: number,
  windowId?: string | null,
  label?: string | null,
): ActivityModel {
  const block = model.blocks[blockId];
  if (name === 'block_created') {
    if (block || transitionActivity('none', 'create') !== 'idle') return model;
    return addBlock(model, { blockId, sessionId, windowId, label }, now);
  }
  if (!block) return model;
  switch (name) {
    case 'block_closed':
      return transitionActivity(block.state, 'close') === 'none' ? removeBlock(model, blockId) : model;
    case 'process_changed':
      return bumpSlot(model, 'process', blockId);
    case 'program_status_changed': {
      const result = block.state === 'blocked' ? bumpSlot(model, 'format', blockId) : model;
      return bumpSlot(result, 'status', blockId);
    }
    case 'program_status_removed':
      return bumpSlot(model, 'status', blockId);
    default:
      return model;
  }
}

function applyVisible(model: ActivityModel, ids: readonly string[]): ActivityModel {
  const visible: string[] = [];
  for (const id of ids) {
    if (!model.blocks[id] || visible.includes(id)) continue;
    visible.push(id);
  }
  let seen = model.seen;
  for (const id of visible) {
    if (model.visible.includes(id)) continue;
    const receipt = model.blocks[id].receipt;
    if (receipt !== null) seen = remember(seen, receipt);
  }
  const sameVisible =
    visible.length === model.visible.length && visible.every((id, index) => id === model.visible[index]);
  if (sameVisible && seen === model.seen) return model;
  let result: ActivityModel = model;
  if (!sameVisible) result = { ...result, visible };
  if (seen !== model.seen) result = { ...result, seen };
  return recomputeUnread(result);
}

function applyMarkRead(model: ActivityModel, target: ActivityTarget): ActivityModel {
  const blocks = resolveTarget(model, target);
  if (blocks.length === 0) return model;
  const key = markKey(target);
  const manual = model.manual.filter((entry) => entry !== key);
  let seen = model.seen;
  for (const block of blocks) {
    if (block.receipt !== null) seen = remember(seen, block.receipt);
  }
  let result: ActivityModel = model;
  if (manual.length !== model.manual.length) result = { ...result, manual };
  if (seen !== model.seen) result = { ...result, seen };
  return recomputeUnread(result);
}

function applyMarkUnread(model: ActivityModel, target: ActivityTarget): ActivityModel {
  const blocks = resolveTarget(model, target);
  if (blocks.length === 0) return model;
  const manual = rememberManual(model.manual, markKey(target));
  if (manual === model.manual) return model;
  return recomputeUnread({ ...model, manual });
}

/** The empty model: no blocks, no marks, and every poll kind assumed supported. */
export function emptyActivity(): ActivityModel {
  return {
    blocks: {},
    seen: [],
    manual: [],
    visible: [],
    slots: {},
    unsupported: { status: false, process: false, format: false },
    nextRequestId: 1,
  };
}

/**
 * Fold one fact into the model. The result is the same object when nothing changed, so a
 * render loop can compare references.
 */
export function reduceActivity(model: ActivityModel, action: ActivityAction): ActivityModel {
  switch (action.type) {
    case 'sync':
      return applySync(model, action.sessionId, action.blocks, action.now);
    case 'event':
      return applyEvent(
        model,
        action.sessionId,
        action.blockId,
        action.name,
        action.now,
        action.windowId,
        action.label,
      );
    case 'snapshot':
      return applySnapshot(model, action.requestId, action.snapshot, action.now);
    case 'poll-failed':
      return applyPollFailure(model, action.requestId, action.code, action.now);
    case 'set-visible':
      return applyVisible(model, action.blocks);
    case 'mark-read':
      return applyMarkRead(model, action.target);
    case 'mark-unread':
      return applyMarkUnread(model, action.target);
  }
}

/** The plan for the facts currently known: the model with those polls marked in flight. */
export interface ActivityPollPlan {
  readonly model: ActivityModel;
  readonly requests: readonly ActivityPollRequest[];
}

interface PollCandidate {
  readonly kind: ActivityPollKind;
  readonly blockId: string;
  readonly urgent: boolean;
  readonly dueAt: number;
  readonly order: number;
}

function inFlightCount(model: ActivityModel): number {
  let count = 0;
  for (const slot of Object.values(model.slots)) if (slot.inFlight) count += 1;
  return count;
}

function slotInterval(slot: ActivityPollSlot, kind: ActivityPollKind, budget: ActivityPollBudget): number {
  const slow = kind === 'format' ? budget.formatIntervalMs : budget.slowIntervalMs;
  return slot.failures > 0 ? Math.min(budget.retryIntervalMs * slot.failures, slow) : slow;
}

/**
 * Decide which polls go out now. At most one request per block and kind is on the wire;
 * events that arrive meanwhile merge into one follow-up answer, and the slow interval
 * refreshes a stale snapshot even when no event came. `maxInFlight` bounds the connection
 * and `maxPerTick` the burst one call may start; requests the caps defer are taken by the
 * next call, which the caller reaches through `activityPollWakeDelay`.
 */
export function planActivityPolls(
  model: ActivityModel,
  now: number,
  budget: ActivityPollBudget = DEFAULT_POLL_BUDGET,
): ActivityPollPlan {
  const inFlight = inFlightCount(model);
  if (inFlight >= budget.maxInFlight) return { model, requests: [] };

  const candidates: PollCandidate[] = [];
  let order = 0;
  for (const block of Object.values(model.blocks)) {
    for (const kind of POLL_KINDS) {
      if (model.unsupported[kind]) continue;
      const slot = model.slots[slotKey(kind, block.blockId)];
      if (!slot || slot.inFlight) continue;
      const urgent = slot.wanted > slot.consumed;
      const interval = slotInterval(slot, kind, budget);
      if (!urgent && now - slot.lastAt < interval) continue;
      candidates.push({
        kind,
        blockId: block.blockId,
        urgent,
        dueAt: urgent ? slot.lastAt : slot.lastAt + interval,
        order,
      });
      order += 1;
    }
  }

  if (candidates.length === 0) return { model, requests: [] };
  candidates.sort(
    (a, b) =>
      Number(b.urgent) - Number(a.urgent) ||
      POLL_ORDER[a.kind] - POLL_ORDER[b.kind] ||
      a.dueAt - b.dueAt ||
      a.order - b.order,
  );

  const take = Math.min(candidates.length, budget.maxPerTick, budget.maxInFlight - inFlight);
  if (take <= 0) return { model, requests: [] };

  const slots = { ...model.slots };
  const requests: ActivityPollRequest[] = [];
  let nextRequestId = model.nextRequestId;
  for (const candidate of candidates.slice(0, take)) {
    const key = slotKey(candidate.kind, candidate.blockId);
    const slot = slots[key];
    const block = model.blocks[candidate.blockId];
    const id = nextRequestId;
    nextRequestId += 1;
    slots[key] = {
      ...slot,
      inFlight: { id, ticket: slot.wanted },
      consumed: slot.wanted,
      lastAt: now,
    };
    requests.push({
      id,
      kind: candidate.kind,
      sessionId: block.sessionId,
      blockId: candidate.blockId,
      reason: candidate.urgent ? 'event' : 'slow',
    });
  }
  return { model: { ...model, slots, nextRequestId }, requests };
}

/**
 * How long an injected timer should wait before the next `planActivityPolls` can start a
 * request: zero when one is due now, a positive delay for the next slow or retry window,
 * and null when nothing is due by time (every answer on the wire wakes the caller instead).
 */
export function activityPollWakeDelay(
  model: ActivityModel,
  now: number,
  budget: ActivityPollBudget = DEFAULT_POLL_BUDGET,
): number | null {
  if (budget.maxPerTick <= 0) return null;
  if (inFlightCount(model) >= budget.maxInFlight) return null;
  let soonest: number | null = null;
  for (const block of Object.values(model.blocks)) {
    for (const kind of POLL_KINDS) {
      if (model.unsupported[kind]) continue;
      const slot = model.slots[slotKey(kind, block.blockId)];
      if (!slot || slot.inFlight) continue;
      if (slot.wanted > slot.consumed) return 0;
      const due = slot.lastAt + slotInterval(slot, kind, budget);
      const delay = Math.max(0, due - now);
      soonest = soonest === null ? delay : Math.min(soonest, delay);
    }
  }
  return soonest;
}

/** The block, when the model knows it. */
export function activityBlock(model: ActivityModel, blockId: string): ActivityBlock | null {
  return model.blocks[blockId] ?? null;
}

/** Every known block of one session, in view order. */
export function sessionBlocks(model: ActivityModel, sessionId: string): ActivityBlock[] {
  return Object.values(model.blocks).filter((block) => block.sessionId === sessionId);
}

/** Whether the block shows an unread report or a local reminder. */
export function isUnread(model: ActivityModel, blockId: string): boolean {
  return model.blocks[blockId]?.unread ?? false;
}

/**
 * Blocks grouped the way Activity lists them: blocked, failed, working, then finished.
 * A block that never reported (a plain shell) is not listed, and a block that reported
 * idle joins Done, as the native list does.
 */
export function activityGroups(model: ActivityModel): { state: ActivityState; blocks: ActivityBlock[] }[] {
  const groups: { state: ActivityState; blocks: ActivityBlock[] }[] = [];
  for (const state of ACTIVITY_ORDER) {
    const blocks = Object.values(model.blocks).filter(
      (block) => block.reported && (block.state === state || (state === 'done' && block.state === 'idle')),
    );
    if (blocks.length > 0) groups.push({ state, blocks });
  }
  return groups;
}

const STATE_LABELS: Readonly<Record<ActivityState, string>> = {
  idle: '대기',
  working: '작업 중',
  blocked: '입력 대기',
  failed: '오류',
  done: '완료',
};

const BLOCKER_LABELS: Readonly<Record<Exclude<ActivityBlocker, null>, string>> = {
  permission: '승인 대기',
  question: '응답 대기',
  auth: '로그인 대기',
};

/** The Korean words activity uses for a block's state. */
export function activityLabel(block: ActivityBlock): string {
  if (block.state === 'blocked' && block.kind !== null) return BLOCKER_LABELS[block.kind];
  return STATE_LABELS[block.state];
}

/** An injected clock, so the polling loop has no timer of its own. */
export interface ActivityClock {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(handle: number): void;
}

export interface ActivityPollerOptions {
  readonly clock: ActivityClock;
  readonly budget?: Partial<ActivityPollBudget>;
  readonly initial?: ActivityModel;
  readonly onChange?: (model: ActivityModel) => void;
  /** Send these polls; answer each with a `snapshot` or `poll-failed` action under its id. */
  readonly onPolls: (requests: readonly ActivityPollRequest[]) => void;
}

/**
 * The reducer and the poll planner over an injected clock. The caller still owns the
 * control socket: `onPolls` sends the requests, and the caller dispatches each answer.
 */
export class ActivityPoller {
  private model: ActivityModel;
  private readonly budget: ActivityPollBudget;
  private timer: number | null = null;
  private stopped = false;
  private pumping = false;

  constructor(private readonly options: ActivityPollerOptions) {
    this.model = options.initial ?? emptyActivity();
    this.budget = { ...DEFAULT_POLL_BUDGET, ...options.budget };
  }

  get state(): ActivityModel {
    return this.model;
  }

  start(): void {
    if (this.stopped) return;
    this.pump();
  }

  dispatch(action: ActivityAction): void {
    if (this.stopped) return;
    const next = reduceActivity(this.model, action);
    if (next !== this.model) {
      this.model = next;
      this.options.onChange?.(next);
    }
    this.pump();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      this.options.clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private pump(): void {
    if (this.stopped || this.pumping) return;
    this.pumping = true;
    try {
      const now = this.options.clock.now();
      const plan = planActivityPolls(this.model, now, this.budget);
      if (plan.model !== this.model) {
        this.model = plan.model;
        this.options.onChange?.(plan.model);
      }
      if (plan.requests.length > 0) this.options.onPolls(plan.requests);
    } finally {
      this.pumping = false;
      this.schedule();
    }
  }

  private schedule(): void {
    if (this.timer !== null) {
      this.options.clock.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.stopped) return;
    const delay = activityPollWakeDelay(this.model, this.options.clock.now(), this.budget);
    if (delay === null) return;
    this.timer = this.options.clock.setTimeout(() => {
      this.timer = null;
      this.pump();
    }, delay);
  }
}
