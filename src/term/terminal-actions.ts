//! Terminal commands and the answers the pane chrome shows. `com.superlogical.terminal.clear`
//! and `.reset` take the block's `{session_id, block_id}` and nothing else; `title`, `pwd` and
//! `process` read back what the terminal's program set, the directory it last reported, and the
//! process tree behind it.
//!
//! Clear and reset are offered per server, not per client: after bootstrap the client reads
//! `block_creator.list` and takes `clear` and `reset` from the terminal creator's `api.methods`,
//! the same rule Velo's native core follows (#647). A failed list offers neither. A
//! `method_not_found` or `revision_too_low` reply retires just the command that was refused,
//! silently: the pane follows the data stream, so there is nothing to show for it. A `not_found`
//! reply means the pane closed while the request was in flight.
//!
//! The server binds features to the revision the hello announced, so a capability list is only
//! a statement about the revision it was read under. The gate is therefore that the snapshot's
//! revision equals the connection's current one; a new link starts with no capabilities until
//! its own list arrives.
//!
//! The control socket is injected as a typed request adapter. Nothing here opens a connection,
//! owns a timer, or touches the DOM: integration into the toolbar and the pane menu belongs to
//! the issues that own those files.

import { TERMINAL_CREATOR } from '../rex/types';

/** Sends one request over the control connection. `RexControl` satisfies this. */
export interface TerminalRequestAdapter {
  /** The revision the welcome negotiated, or 0 before one arrives. */
  readonly negotiatedRevision: number;
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T>;
}

/** The commands the terminal creator may offer. */
export type TerminalCommand = 'clear' | 'reset';

/** The block methods these commands and queries call. */
export const TERMINAL_METHOD = {
  listCreators: 'block_creator.list',
  clear: 'com.superlogical.terminal.clear',
  reset: 'com.superlogical.terminal.reset',
  title: 'com.superlogical.terminal.title',
  pwd: 'com.superlogical.terminal.pwd',
  process: 'com.superlogical.terminal.process',
} as const;

const COMMAND_METHOD: Readonly<Record<TerminalCommand, string>> = {
  clear: TERMINAL_METHOD.clear,
  reset: TERMINAL_METHOD.reset,
};

/** The terminal creator's methods that matter here; the rest of its API is not read. */
const TERMINAL_ACTIONS: readonly TerminalCommand[] = ['clear', 'reset'];

/**
 * What `block_creator.list` said about this link. `revision` is the negotiated revision the
 * answer was read under; null before the first answer and after `forgetCapabilities`.
 */
export interface TerminalCapabilities {
  readonly revision: number | null;
  readonly clear: boolean;
  readonly reset: boolean;
}

/** No link has listed its terminal creator yet. */
export const NO_TERMINAL_CAPABILITIES: TerminalCapabilities = {
  revision: null,
  clear: false,
  reset: false,
};

/** Empty capabilities for a revision whose list failed or named no terminal creator. */
export function terminalCapabilitiesAt(revision: number | null): TerminalCapabilities {
  return { revision, clear: false, reset: false };
}

/**
 * Read the terminal creator's methods from a `block_creator.list` answer. Only a method whose
 * schema is an object counts, as the server's own method list states; a creator that leaves
 * `api.methods` out offers none. An answer of the wrong shape, or one that never names the
 * terminal creator, offers nothing.
 */
export function parseTerminalCapabilities(answer: unknown, revision: number): TerminalCapabilities {
  const creators = isRecord(answer) && Array.isArray(answer.creators) ? answer.creators : [];
  const methods = terminalCreatorMethods(creators);
  return {
    revision,
    clear: methods.has('clear'),
    reset: methods.has('reset'),
  };
}

function terminalCreatorMethods(creators: readonly unknown[]): Set<string> {
  const methods = new Set<string>();
  for (const creator of creators) {
    if (!isRecord(creator) || creator.name !== TERMINAL_CREATOR) continue;
    const api = creator.api;
    const given = isRecord(api) ? api.methods : null;
    if (!isRecord(given)) continue;
    for (const name of TERMINAL_ACTIONS) {
      if (isRecord(given[name])) methods.add(name);
    }
  }
  return methods;
}

/**
 * Whether `command` may run over a connection whose negotiated revision is `revision`. The
 * snapshot must have been read under that same revision, and the terminal creator must have
 * listed the method.
 */
export function terminalCommandAvailable(
  capabilities: TerminalCapabilities,
  command: TerminalCommand,
  revision: number,
): boolean {
  return capabilities.revision === revision && capabilities[command];
}

/** What a failed request says: the server's code when it was a control error, and the words. */
export interface TerminalProblem {
  /** The server's error code, or `request` for a failure before the server answered. */
  readonly code: string;
  /** The server's message, or the thrown error's message. */
  readonly message: string;
  /** A Korean line for a status strip or a toast. */
  readonly display: string;
}

/** A clear or reset: done, silently unavailable, or refused for a pane that has gone. */
export type TerminalCommandOutcome =
  | { readonly state: 'done' }
  | { readonly state: 'unsupported' }
  | { readonly state: 'block_gone' }
  | { readonly state: 'error'; readonly problem: TerminalProblem };

/** A query: its parsed value, or the same three failures a command reports. */
export type TerminalQuery<T> =
  | { readonly state: 'ok'; readonly value: T }
  | { readonly state: 'unsupported' }
  | { readonly state: 'block_gone' }
  | { readonly state: 'error'; readonly problem: TerminalProblem };

/** The process a title or a directory came from. Compare the pid and the name together. */
export interface TerminalOwner {
  readonly pid: number;
  readonly name: string;
}

/** `com.superlogical.terminal.title`: the title a program set, and who set it. */
export interface TerminalTitle {
  /** Empty when no title is set, or a reset cleared it. */
  readonly title: string;
  readonly owner: TerminalOwner | null;
}

/** `com.superlogical.terminal.pwd`: the directory a program last reported. */
export interface TerminalPwd {
  /** A `file:` URL when the program used OSC 7, a plain path otherwise; null when unreported. */
  readonly pwd: string | null;
  readonly owner: TerminalOwner | null;
}

/** One process of a `com.superlogical.terminal.process` answer. */
export interface TerminalProcessInfo {
  readonly pid: number;
  readonly userId: number;
  readonly user: string | null;
  readonly name: string;
  /** The resolved executable path, when it could be read. */
  readonly path: string | null;
  /** The unresolved path the executable was started through, when it differs. */
  readonly invokedPath: string | null;
  readonly argv0: string | null;
  /** The script an interpreter such as node or python runs. */
  readonly script: string | null;
  readonly cwd: string | null;
}

/** How the terminal's program exited. Null while it still runs. */
export interface TerminalExit {
  readonly exitCode: number;
  readonly error: string | null;
}

/** `com.superlogical.terminal.process`: the shell, its foreground program and how it exited. */
export interface TerminalProcess {
  /** The process the terminal started, usually a shell. */
  readonly child: TerminalProcessInfo | null;
  /** The program in the foreground, such as the command a shell runs now. */
  readonly foreground: TerminalProcessInfo | null;
  /** From the foreground's parent down to the child, nearest first. */
  readonly ancestors: readonly TerminalProcessInfo[];
  readonly lastExit: TerminalExit | null;
  /** The home directory the program inherited, for showing `~` in paths. */
  readonly home: string | null;
}

/**
 * Clear/reset, title/pwd/process and the capability gate over one injected control adapter.
 * Read `refreshCapabilities()` once after bootstrap, then enable commands with `supports()`.
 * A reconnect changes the negotiated revision, so the previous snapshot stops counting and the
 * next command refreshes it; `forgetCapabilities()` drops it at disconnect.
 */
export class TerminalActions {
  private snapshot: TerminalCapabilities = NO_TERMINAL_CAPABILITIES;
  private pending: { revision: number; promise: Promise<TerminalCapabilities> } | null = null;
  private generation = 0;

  constructor(
    private readonly control: TerminalRequestAdapter,
    private readonly onChange?: (capabilities: TerminalCapabilities) => void,
  ) { }

  /** What the current link last listed. Read `supports` rather than the flags for a gate. */
  get capabilities(): TerminalCapabilities {
    return this.snapshot;
  }

  /** Whether `command` is offered over the link as it stands now. */
  supports(command: TerminalCommand): boolean {
    return terminalCommandAvailable(this.snapshot, command, this.control.negotiatedRevision);
  }

  /**
   * Read `block_creator.list` and keep the terminal creator's `clear`/`reset` methods. A failed
   * answer keeps both off rather than leaving a stale grant. One request is in flight per
   * revision; asking again while it runs returns the same promise.
   */
  refreshCapabilities(): Promise<TerminalCapabilities> {
    const revision = this.control.negotiatedRevision;
    if (this.pending && this.pending.revision === revision) return this.pending.promise;
    const generation = this.generation;
    const promise = this.control
      .request(TERMINAL_METHOD.listCreators)
      .then(
        (answer) => parseTerminalCapabilities(answer, revision),
        () => terminalCapabilitiesAt(revision),
      )
      .then((capabilities) => {
        if (this.pending?.promise === promise) this.pending = null;
        // A list read on a replaced or forgotten link says nothing about the current one.
        if (generation !== this.generation || this.control.negotiatedRevision !== revision) {
          return this.snapshot;
        }
        this.snapshot = capabilities;
        this.onChange?.(capabilities);
        return capabilities;
      });
    this.pending = { revision, promise };
    return promise;
  }

  /** Drop the snapshot when the link ends; the next command refreshes against the new link. */
  forgetCapabilities(): void {
    this.generation += 1;
    this.pending = null;
    this.snapshot = NO_TERMINAL_CAPABILITIES;
    this.onChange?.(this.snapshot);
  }

  /** `clear`: blank the screen and scrollback, keeping the current line. */
  clear(sessionId: string, blockId: string): Promise<TerminalCommandOutcome> {
    return this.runCommand('clear', sessionId, blockId);
  }

  /** `reset`: return the terminal to its starting state, clearing the screen and scrollback. */
  reset(sessionId: string, blockId: string): Promise<TerminalCommandOutcome> {
    return this.runCommand('reset', sessionId, blockId);
  }

  /** `title`: the title a program set and the process that set it. */
  title(sessionId: string, blockId: string): Promise<TerminalQuery<TerminalTitle>> {
    return this.query(TERMINAL_METHOD.title, readTitle, sessionId, blockId);
  }

  /** `pwd`: the directory a program last reported. */
  pwd(sessionId: string, blockId: string): Promise<TerminalQuery<TerminalPwd>> {
    return this.query(TERMINAL_METHOD.pwd, readPwd, sessionId, blockId);
  }

  /** `process`: the terminal's shell, foreground program, ancestors and last exit. */
  process(sessionId: string, blockId: string): Promise<TerminalQuery<TerminalProcess>> {
    return this.query(TERMINAL_METHOD.process, readProcess, sessionId, blockId);
  }

  private async runCommand(
    command: TerminalCommand,
    sessionId: string,
    blockId: string,
  ): Promise<TerminalCommandOutcome> {
    if (!this.supports(command)) {
      // The revision may have moved (a reconnect) before the caller noticed; ask the new link
      // once, then trust its answer for this revision.
      if (this.snapshot.revision !== this.control.negotiatedRevision) {
        await this.refreshCapabilities();
      }
      if (!this.supports(command)) return { state: 'unsupported' };
    }
    try {
      await this.control.request(COMMAND_METHOD[command], { session_id: sessionId, block_id: blockId });
      return { state: 'done' };
    } catch (cause) {
      const { code } = requestFailure(cause);
      if (code === 'method_not_found' || code === 'revision_too_low') {
        this.retire(command);
        return { state: 'unsupported' };
      }
      if (code === 'not_found') return { state: 'block_gone' };
      return { state: 'error', problem: terminalProblem(cause) };
    }
  }

  private async query<T>(
    method: string,
    parse: (answer: unknown) => T,
    sessionId: string,
    blockId: string,
  ): Promise<TerminalQuery<T>> {
    try {
      const answer = await this.control.request(method, { session_id: sessionId, block_id: blockId });
      return { state: 'ok', value: parse(answer) };
    } catch (cause) {
      const { code } = requestFailure(cause);
      // The pane closed under the request; its tab's own state says so.
      if (code === 'not_found') return { state: 'block_gone' };
      // An older server without the query leaves the field unknown, as a refused command is.
      if (code === 'method_not_found' || code === 'revision_too_low') return { state: 'unsupported' };
      return { state: 'error', problem: terminalProblem(cause) };
    }
  }

  private retire(command: TerminalCommand): void {
    if (!this.snapshot[command]) return;
    const next: TerminalCapabilities = { ...this.snapshot, [command]: false };
    this.snapshot = next;
    this.onChange?.(next);
  }
}

/** A Korean line for a request that failed before the pane could show its own reason. */
export function terminalProblem(cause: unknown): TerminalProblem {
  const { code, message } = requestFailure(cause);
  return {
    code: code ?? 'request',
    message,
    display: `터미널에 요청하지 못했습니다: ${message}`,
  };
}

function requestFailure(cause: unknown): { code: string | null; message: string } {
  if (isRecord(cause)) {
    return {
      code: typeof cause.code === 'string' ? cause.code : null,
      message: typeof cause.message === 'string' ? cause.message : String(cause),
    };
  }
  return { code: null, message: cause instanceof Error ? cause.message : String(cause) };
}

function readTitle(answer: unknown): TerminalTitle {
  if (!isRecord(answer)) return { title: '', owner: null };
  return {
    title: text(answer.title) ?? '',
    owner: readOwner(answer.owner),
  };
}

function readPwd(answer: unknown): TerminalPwd {
  if (!isRecord(answer)) return { pwd: null, owner: null };
  return {
    pwd: text(answer.pwd),
    owner: readOwner(answer.owner),
  };
}

function readProcess(answer: unknown): TerminalProcess {
  if (!isRecord(answer)) {
    return { child: null, foreground: null, ancestors: [], lastExit: null, home: null };
  }
  const ancestors = Array.isArray(answer.ancestors)
    ? answer.ancestors.map(readProcessInfo).filter((entry): entry is TerminalProcessInfo => entry !== null)
    : [];
  return {
    child: readProcessInfo(answer.child),
    foreground: readProcessInfo(answer.foreground),
    ancestors,
    lastExit: readExit(answer.last_exit),
    home: text(answer.home),
  };
}

function readOwner(value: unknown): TerminalOwner | null {
  if (!isRecord(value)) return null;
  const pid = integer(value.pid);
  const name = text(value.name);
  if (pid === null || name === null) return null;
  return { pid, name };
}

function readProcessInfo(value: unknown): TerminalProcessInfo | null {
  if (!isRecord(value)) return null;
  const pid = integer(value.pid);
  const name = text(value.name);
  // `pid`, `user_id` and `name` are required; a process without them cannot be named.
  if (pid === null || name === null) return null;
  return {
    pid,
    userId: integer(value.user_id) ?? 0,
    user: text(value.user),
    name,
    path: text(value.path),
    invokedPath: text(value.invoked_path),
    argv0: text(value.argv0),
    script: text(value.script),
    cwd: text(value.cwd),
  };
}

function readExit(value: unknown): TerminalExit | null {
  if (!isRecord(value)) return null;
  const exitCode = integer(value.exit_code);
  if (exitCode === null) return null;
  return { exitCode, error: text(value.error) };
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function integer(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
