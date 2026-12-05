// SPDX-License-Identifier: MPL-2.0
import type { ConnectionDetail, ConnectionListener, ConnectionState } from '@otheater/client';
import type {
  TerminalClientMessage,
  TerminalInfo,
  TerminalServerMessage,
} from '@otheater/protocol';
import type { BangSocketLike, BangTerminal } from './shell.js';

/** A session as the daemon lists it; the test changes what it needs. */
export function terminalInfo(id: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
  return {
    id,
    scenarioId: 'S1',
    origin: 'producer',
    label: 'shell',
    state: 'running',
    exitCode: null,
    signal: null,
    cols: 80,
    rows: 24,
    pty: true,
    place: 'sandbox',
    startedAt: 1000,
    outputBytes: 0,
    ...over,
  };
}

export interface FakeTerminalScript {
  /** The sessions the daemon lists when the socket opens. Default: none. */
  readonly sessions?: readonly TerminalInfo[];
  /** What the daemon answers to `open`: the session it makes, or a refusal. Default: a pty shell `T1`. */
  readonly open?:
    TerminalInfo | { readonly refuse: string; readonly code?: 'forbidden' | 'conflict' };
  /** The socket never reaches `open` and goes to `retrying` (the daemon is down). */
  readonly down?: boolean;
}

/**
 * A terminal socket that the test drives (nothing real runs): it plays the part of the daemon for
 * `sessions` and `open`, records every frame the controller sends, and lets the test say what the
 * shell prints.
 */
export class FakeTerminalSocket implements BangSocketLike {
  state: ConnectionState = 'connecting';
  detail: ConnectionDetail = { attempt: 0 };
  readonly sent: TerminalClientMessage[] = [];
  started = false;
  closed = false;
  /** What the next `send` throws, when set (a socket that is not open). */
  failSend: Error | undefined;
  readonly #messages = new Set<(message: TerminalServerMessage) => void>();
  readonly #states = new Set<ConnectionListener>();
  readonly #script: FakeTerminalScript;

  constructor(script: FakeTerminalScript = {}) {
    this.#script = script;
  }

  onMessage(listener: (message: TerminalServerMessage) => void): () => void {
    this.#messages.add(listener);
    return () => {
      this.#messages.delete(listener);
    };
  }

  onState(listener: ConnectionListener): () => void {
    this.#states.add(listener);
    return () => {
      this.#states.delete(listener);
    };
  }

  start(): this {
    this.started = true;
    if (this.#script.down === true) {
      this.setState('retrying', { attempt: 1, delayMs: 1000 });
      return this;
    }
    this.setState('open', { attempt: 0 });
    this.emit({ type: 'sessions', sessions: [...(this.#script.sessions ?? [])] });
    return this;
  }

  send(frame: TerminalClientMessage): void {
    if (this.failSend !== undefined) throw this.failSend;
    if (this.state !== 'open') throw new Error('the terminal socket is not open');
    this.sent.push(frame);
    if (frame.type === 'open') {
      const answer = this.#script.open ?? terminalInfo('T1');
      if ('refuse' in answer) {
        this.emit({
          type: 'error',
          error: { code: answer.code ?? 'forbidden', message: answer.refuse },
        });
        return;
      }
      this.emit({
        type: 'opened',
        terminal: answer,
        ...(frame.clientId === undefined ? {} : { clientId: frame.clientId }),
      });
    } else if (frame.type === 'attach') {
      const known = (this.#script.sessions ?? []).find((s) => s.id === frame.terminalId);
      if (known === undefined) {
        this.emit({
          type: 'error',
          terminalId: frame.terminalId,
          error: { code: 'not_found', message: 'no such session' },
        });
        return;
      }
      this.emit({ type: 'attached', terminal: known });
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.setState('closed', { attempt: this.detail.attempt });
  }

  setState(state: ConnectionState, detail: ConnectionDetail = { attempt: 0 }): void {
    this.state = state;
    this.detail = detail;
    for (const listener of [...this.#states]) listener(state, detail);
  }

  /** The daemon sends `frame`. */
  emit(frame: TerminalServerMessage): void {
    for (const listener of [...this.#messages]) listener(frame);
  }

  /** The shell printed `data`. */
  print(terminalId: string, offset: number, data: string): void {
    this.emit({ type: 'output', terminalId, offset, data });
  }

  /** What the controller sent of one type, in order. */
  sentOf<Type extends TerminalClientMessage['type']>(
    type: Type,
  ): Extract<TerminalClientMessage, { type: Type }>[] {
    return this.sent.filter(
      (frame): frame is Extract<TerminalClientMessage, { type: Type }> => frame.type === type,
    );
  }

  /** Everything the controller typed into the shell, joined. */
  typed(): string {
    return this.sentOf('input')
      .map((frame) => frame.data)
      .join('');
  }
}

/** The sockets the TUI opened, by scenario, newest last. */
export class FakeTerminalServer {
  readonly sockets: FakeTerminalSocket[] = [];
  script: FakeTerminalScript;

  constructor(script: FakeTerminalScript = {}) {
    this.script = script;
  }

  /** What `ApiClient.terminal` is replaced with. */
  readonly open = (): FakeTerminalSocket => {
    const socket = new FakeTerminalSocket(this.script);
    this.sockets.push(socket);
    return socket;
  };

  latest(): FakeTerminalSocket | undefined {
    return this.sockets.at(-1);
  }
}

// eslint-disable-next-line no-control-regex -- the escape is what the notes of the screen start with
const ANSI_STYLE = /\u001b\[\d+m/gu;

/** A terminal the test types on and reads: stands for `process.stdin` and `process.stdout`. */
export class FakeBangTerminal implements BangTerminal {
  columns = 100;
  rows = 30;
  /** Everything written to the screen, in order. */
  readonly written: string[] = [];
  /** `true` between `takeInput` and its release. */
  hasKeyboard = false;
  /** How many times the keyboard was taken and given back. */
  takes = 0;
  releases = 0;
  #onData: ((data: string) => void) | undefined;
  readonly #resize = new Set<() => void>();
  /** A callback that runs the first time something is written (to see what the keyboard looked like then). */
  onFirstWrite: (() => void) | undefined;

  write(text: string): void {
    this.onFirstWrite?.();
    this.onFirstWrite = undefined;
    this.written.push(text);
  }

  takeInput(onData: (data: string) => void): () => void {
    this.hasKeyboard = true;
    this.takes += 1;
    this.#onData = onData;
    return () => {
      this.hasKeyboard = false;
      this.releases += 1;
      this.#onData = undefined;
    };
  }

  onResize(listener: () => void): () => void {
    this.#resize.add(listener);
    return () => {
      this.#resize.delete(listener);
    };
  }

  /** The Producer types `data` (one chunk of stdin). */
  type(data: string): void {
    this.#onData?.(data);
  }

  /** The terminal changes size. */
  resizeTo(columns: number, rows: number): void {
    this.columns = columns;
    this.rows = rows;
    for (const listener of [...this.#resize]) listener();
  }

  /** The screen as one string, with the escapes of the notes stripped (the control codes of the shell stay). */
  screen(): string {
    return this.written.join('').replaceAll(ANSI_STYLE, '');
  }
}
