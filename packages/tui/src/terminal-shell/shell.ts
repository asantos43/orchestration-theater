// SPDX-License-Identifier: MPL-2.0
import {
  freshOutput,
  inputChunks,
  inputModeFor,
  LineEditor,
  type ChatBangInputMode,
  type ChatBangSessionMode,
  type ConnectionDetail,
  type ConnectionListener,
  type ConnectionState,
} from '@otheater/client';
import type {
  TerminalClientMessage,
  TerminalInfo,
  TerminalServerMessage,
} from '@otheater/protocol';

/**
 * The interactive `!` of the TUI (P13c of docs/32): the Producer's shell, run by the daemon through
 * the `TerminalSession` port (the same one the Terminal tab of the web uses), with the terminal of
 * the TUI handed over to it. In the TUI "the Producer takes the terminal over" (architecture,
 * section 10): Ink suspends itself, the shell draws on the screen the terminal had before the TUI,
 * and when it ends Ink takes the screen back.
 *
 * Two phases, because Ink must not be suspended for a shell that is not there:
 * - {@link BangShell.open} (Ink still on screen) connects, asks for the shell and learns whether the
 *   daemon agreed. A refusal (`app.terminal: off`, no sandbox, too many sessions) comes back as
 *   text for the chat and the screen never changes;
 * - {@link BangShell.attach} (inside the suspension of Ink) writes the output, reads the keys and
 *   returns when the Producer leaves or the shell ends.
 *
 * The socket and the terminal are ports (`BangSocketLike`, `BangTerminal`), so a test drives the
 * whole thing with a fake socket and a fake terminal.
 */

/** What the controller needs of `TerminalSocket` (the real one fits, and so does a test's). */
export interface BangSocketLike {
  readonly state: ConnectionState;
  readonly detail: ConnectionDetail;
  onMessage(listener: (message: TerminalServerMessage) => void): () => void;
  onState(listener: ConnectionListener): () => void;
  start(): unknown;
  send(frame: TerminalClientMessage): void;
  close(): void;
}

/** The terminal of the TUI, as the shell sees it while Ink is suspended. */
export interface BangTerminal {
  readonly columns: number;
  readonly rows: number;
  write(text: string): void;
  /** Takes the keyboard (raw mode) and gives each chunk of input to `onData`. Returns the way back. */
  takeInput(onData: (data: string) => void): () => void;
  /** Tells when the terminal changes size. */
  onResize(listener: () => void): () => void;
}

/** Why the shell could not start. `refused` is the daemon's no (its message goes to the chat). */
export type BangOpen =
  | { readonly kind: 'ready'; readonly info: TerminalInfo; readonly resumed: boolean }
  | { readonly kind: 'refused'; readonly message: string; readonly code: string }
  | { readonly kind: 'failed'; readonly message: string };

/** How the shell ended. */
export type BangEnd =
  | { readonly kind: 'exited'; readonly exitCode: number | null; readonly signal: string | null }
  /** The Producer left. `closed`: the shell was ended (`close` mode and the frame went); otherwise it runs on. */
  | { readonly kind: 'left'; readonly closed: boolean; readonly detached: boolean }
  /** The daemon refused or lost the session after it had started. */
  | { readonly kind: 'error'; readonly message: string }
  /** The connection fell for good (it gave up trying again). */
  | { readonly kind: 'lost'; readonly message: string };

/** The words of the screen of the shell (the caller translates them). */
export interface BangTexts {
  header(info: TerminalInfo, input: 'line' | 'raw'): string;
  resumed(): string;
  reconnecting(): string;
  reconnected(): string;
  notSent(): string;
  exited(exitCode: number | null, signal: string | null): string;
  left(closed: boolean): string;
}

export interface BangShellOptions {
  readonly socket: BangSocketLike;
  /** `ui.chat.bangSession`. */
  readonly session: ChatBangSessionMode;
  /** `ui.chat.bangInput`. */
  readonly input: ChatBangInputMode;
  /** The size the shell starts with. */
  readonly cols: number;
  readonly rows: number;
  /** An id that tells the `opened` of this shell from any other. */
  readonly clientId: string;
  /** A command to type as the first line (`ui.chat.bang: interactive` with `!comando`). */
  readonly first?: string | undefined;
}

const DIM = '\u001b[2m';
const RESET = '\u001b[0m';
/** `^]` (Ctrl+]): leaves the shell, as in telnet. */
const LEAVE_KEY = '\u001d';
/** `^D` (Ctrl+D). */
const EOF_KEY = '\u0004';

/** A note of the shell screen: dim, on a line of its own. */
function note(text: string): string {
  return `${DIM}${text}${RESET}\r\n`;
}

/** The session the `keep` mode picks up again: the newest Producer shell that still runs. */
export function resumableSession(sessions: readonly TerminalInfo[]): TerminalInfo | undefined {
  return sessions
    .filter((session) => session.origin === 'producer' && session.state === 'running')
    .sort((a, b) => b.startedAt - a.startedAt)[0];
}

export class BangShell {
  readonly #o: BangShellOptions;
  readonly #socket: BangSocketLike;
  readonly #offs: (() => void)[] = [];
  #info: TerminalInfo | undefined;
  #resumed = false;
  #asked = false;
  #opening: ((outcome: BangOpen) => void) | undefined;
  /** Output that arrived before the screen was ready: written first. */
  #queue: { readonly offset: number; readonly data: string }[] = [];
  #have = 0;
  #term: BangTerminal | undefined;
  #texts: BangTexts | undefined;
  #mode: 'line' | 'raw' = 'line';
  readonly #editor = new LineEditor();
  #end: BangEnd | undefined;
  #finishAttach: ((end: BangEnd) => void) | undefined;
  #wasDown = false;
  #stopInput: (() => void) | undefined;

  constructor(options: BangShellOptions) {
    this.#o = options;
    this.#socket = options.socket;
  }

  /** The session, once `open` said `ready`. */
  get info(): TerminalInfo | undefined {
    return this.#info;
  }

  /**
   * Phase 1 (Ink still on screen): connects and asks for the shell. It does not settle while the
   * socket is trying to connect; a connection that does not come at once (`retrying`) is a failure
   * here, because the Producer is waiting at a chat that has not changed.
   */
  open(): Promise<BangOpen> {
    return new Promise<BangOpen>((resolve) => {
      this.#opening = (outcome) => {
        this.#opening = undefined;
        if (outcome.kind !== 'ready') this.abort();
        resolve(outcome);
      };
      this.#offs.push(
        this.#socket.onMessage((message) => {
          this.#onMessage(message);
        }),
        this.#socket.onState((state, detail) => {
          this.#onState(state, detail);
        }),
      );
      this.#socket.start();
    });
  }

  /**
   * Phase 2 (inside the suspension of Ink): the screen and the keys belong to the shell until it
   * returns. Always resolves; the socket is closed when it does.
   */
  attach(terminal: BangTerminal, texts: BangTexts): Promise<BangEnd> {
    const info = this.#info;
    if (info === undefined) return Promise.resolve({ kind: 'error', message: 'no shell' });
    this.#term = terminal;
    this.#texts = texts;
    this.#mode = inputModeFor(this.#o.input, info);
    terminal.write(note(texts.header(info, this.#mode)));
    if (this.#resumed) terminal.write(note(texts.resumed()));
    for (const part of this.#queue) this.#show(part.offset, part.data);
    this.#queue = [];
    return new Promise<BangEnd>((resolve) => {
      this.#finishAttach = resolve;
      if (this.#end !== undefined) {
        this.#settle();
        return;
      }
      this.#stopInput = terminal.takeInput((data) => {
        this.#onKey(data);
      });
      this.#offs.push(
        terminal.onResize(() => {
          this.#send({
            type: 'resize',
            terminalId: info.id,
            cols: Math.max(1, terminal.columns),
            rows: Math.max(1, terminal.rows),
          });
        }),
      );
      const first = this.#o.first;
      if (first !== undefined) {
        // A session with no pseudo-terminal does not echo: the line is shown as the editor would.
        if (this.#mode === 'line') terminal.write(`${first}\r\n`);
        this.#sendInput(`${first}\n`);
      }
    });
  }

  /** Ends everything without a word: the socket closes, the shell stays where the daemon keeps it. */
  abort(): void {
    this.#stopInput?.();
    this.#stopInput = undefined;
    for (const off of this.#offs.splice(0)) off();
    this.#socket.close();
    const opening = this.#opening;
    this.#opening = undefined;
    opening?.({ kind: 'failed', message: 'cancelled' });
  }

  #onMessage(message: TerminalServerMessage): void {
    switch (message.type) {
      case 'sessions': {
        if (this.#asked) return;
        this.#asked = true;
        const again = this.#o.session === 'keep' ? resumableSession(message.sessions) : undefined;
        if (again !== undefined) {
          this.#resumed = true;
          this.#send({ type: 'attach', terminalId: again.id });
        } else {
          this.#send({
            type: 'open',
            cols: Math.max(1, this.#o.cols),
            rows: Math.max(1, this.#o.rows),
            clientId: this.#o.clientId,
          });
        }
        return;
      }
      case 'opened': {
        if (message.clientId !== this.#o.clientId || this.#info !== undefined) return;
        this.#ready(message.terminal);
        return;
      }
      case 'attached': {
        if (this.#info === undefined && this.#resumed) this.#ready(message.terminal);
        return;
      }
      case 'output': {
        if (message.terminalId !== this.#info?.id) return;
        if (this.#term === undefined) this.#queue.push(message);
        else this.#show(message.offset, message.data);
        return;
      }
      case 'exit': {
        if (message.terminalId !== this.#info?.id) return;
        this.#conclude({ kind: 'exited', exitCode: message.exitCode, signal: message.signal });
        return;
      }
      case 'error': {
        // While opening there is one request on the way, so every error is its answer (an `attach`
        // of a session that is gone names that session, which this shell has not adopted yet).
        const opening = this.#opening !== undefined;
        const mine =
          opening || message.terminalId === undefined || message.terminalId === this.#info?.id;
        if (!mine) return;
        if (this.#opening !== undefined) {
          this.#opening({
            kind: 'refused',
            message: message.error.message,
            code: message.error.code,
          });
          return;
        }
        this.#conclude({ kind: 'error', message: message.error.message });
        return;
      }
      case 'resized':
        return;
    }
  }

  #ready(info: TerminalInfo): void {
    this.#info = info;
    this.#opening?.({ kind: 'ready', info, resumed: this.#resumed });
  }

  #onState(state: ConnectionState, detail: ConnectionDetail): void {
    if (this.#opening !== undefined) {
      if (state === 'retrying' || state === 'closed') {
        this.#opening({
          kind: 'failed',
          message: detail.error?.message ?? `the connection is ${state}`,
        });
      }
      return;
    }
    const term = this.#term;
    const texts = this.#texts;
    if (term === undefined || texts === undefined || this.#end !== undefined) return;
    if (state === 'retrying' && !this.#wasDown) {
      this.#wasDown = true;
      term.write(note(texts.reconnecting()));
    } else if (state === 'open' && this.#wasDown) {
      this.#wasDown = false;
      term.write(note(texts.reconnected()));
    } else if (state === 'closed') {
      this.#conclude({
        kind: 'lost',
        message: detail.error?.message ?? 'the connection was closed',
      });
    }
  }

  /** Writes what the screen does not have yet. */
  #show(offset: number, data: string): void {
    const fresh = freshOutput(this.#have, offset, data);
    this.#have = fresh.have;
    if (fresh.data === '') return;
    // The `pipe` adapter has no pseudo-terminal, so nobody turns `\n` into a new line on the screen.
    const text =
      this.#info?.pty === false ? fresh.data.replaceAll(/(?<!\r)\n/gu, '\r\n') : fresh.data;
    this.#term?.write(text);
  }

  #onKey(data: string): void {
    if (this.#end !== undefined) return;
    if (data === LEAVE_KEY) {
      this.#leave();
      return;
    }
    if (this.#mode === 'raw') {
      this.#sendInput(data);
      return;
    }
    if (data === EOF_KEY && this.#editor.line === '') {
      this.#leave();
      return;
    }
    const step = this.#editor.feed(data);
    if (step.echo !== '') this.#term?.write(step.echo);
    for (const line of step.send) this.#sendInput(line);
  }

  #sendInput(data: string): void {
    const id = this.#info?.id;
    if (id === undefined) return;
    for (const chunk of inputChunks(data)) {
      if (!this.#send({ type: 'input', terminalId: id, data: chunk })) {
        // Nothing was sent: a shell that gets keys late is worse than one that does not.
        const texts = this.#texts;
        if (texts !== undefined) this.#term?.write(note(texts.notSent()));
        return;
      }
    }
  }

  /** Sends a frame; `false` when the socket is not open (nothing is queued). */
  #send(frame: TerminalClientMessage): boolean {
    try {
      this.#socket.send(frame);
      return true;
    } catch {
      return false;
    }
  }

  /** The Producer leaves: `close` ends the shell, `keep` only detaches from it. */
  #leave(): void {
    const id = this.#info?.id;
    if (id === undefined) return;
    const keep = this.#o.session === 'keep';
    const sent = this.#send(
      keep ? { type: 'detach', terminalId: id } : { type: 'close', terminalId: id },
    );
    this.#conclude({ kind: 'left', closed: sent && !keep, detached: sent && keep });
  }

  #conclude(end: BangEnd): void {
    if (this.#end !== undefined) return;
    this.#end = end;
    this.#settle();
  }

  /** Says the last words on the screen and hands `attach` its end (once both exist). */
  #settle(): void {
    const end = this.#end;
    const finish = this.#finishAttach;
    if (end === undefined || finish === undefined) return; // `attach` has not been called yet: it will find the end.
    this.#finishAttach = undefined;
    const term = this.#term;
    const texts = this.#texts;
    if (term !== undefined && texts !== undefined) {
      if (end.kind === 'exited') term.write(note(texts.exited(end.exitCode, end.signal)));
      else if (end.kind === 'left') term.write(note(texts.left(end.closed)));
    }
    this.abort();
    finish(end);
  }
}
