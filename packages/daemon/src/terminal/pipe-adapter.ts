// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import {
  AdapterUnavailable,
  Conflict,
  NotFound,
  TERMINAL_SESSION_PORT_VERSION,
  type Clock,
  type LaunchedProcess,
  type ProcessLauncher,
  type TerminalEndReason,
  type TerminalListener,
  type TerminalOpenOptions,
  type TerminalRead,
  type TerminalReadOptions,
  type TerminalResizeResult,
  type TerminalSessionCapabilities,
  type TerminalSessionEvent,
  type TerminalSessionInfo,
  type TerminalSessionPort,
  type TerminalSize,
} from '@otheater/core';
import { DRAIN_MS } from '../tools/run-command.js';

/** How many ended sessions the adapter keeps (listed and readable) before it drops the oldest. [proposta] */
export const DEFAULT_KEEP_EXITED = 8;

export interface PipeTerminalOptions {
  readonly launcher: ProcessLauncher;
  readonly clock: Clock;
  /** How many ended sessions stay listed. Default {@link DEFAULT_KEEP_EXITED}. */
  readonly keepExited?: number;
}

/** A piece of output the buffer holds: the offset of its first byte, its size in bytes, its text. */
interface Chunk {
  offset: number;
  bytes: number;
  text: string;
}

type CloseReason = Exclude<TerminalEndReason, 'exited' | 'failed'>;

/** Reads a stream until it ends, errors or is cancelled. Never rejects. */
function pump(stream: ReadableStream<Uint8Array>, onChunk: (chunk: Uint8Array) => void) {
  const reader = stream.getReader();
  let broke = false;
  const done = (async () => {
    try {
      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) return;
        onChunk(value);
      }
    } catch {
      broke = true;
    }
  })();
  return {
    done,
    cancel: () => reader.cancel().catch(() => undefined),
    broke: () => broke,
  };
}

class PipeSession {
  readonly id = `term_${randomUUID().slice(0, 8)}`;
  readonly owner: string;
  readonly label: string;
  readonly pid: number;
  readonly startedAt: number;
  readonly listeners = new Set<TerminalListener>();
  readonly #proc: LaunchedProcess;
  readonly #bufferBytes: number;
  readonly #chunks: Chunk[] = [];
  #buffered = 0;
  #outputBytes = 0;
  #cut = false;
  #size: TerminalSize;
  #state: 'running' | 'exited' = 'running';
  #exitCode: number | null = null;
  #signal: string | null = null;
  #endReason: TerminalEndReason | null = null;
  #endedAt: number | null = null;
  #closeReason: CloseReason | undefined;
  readonly #writer: WritableStreamDefaultWriter<Uint8Array>;
  /** Resolves, once, when the session has ended and its last event was told. */
  readonly ended: Promise<TerminalSessionInfo>;

  constructor(
    options: TerminalOpenOptions,
    proc: LaunchedProcess,
    clock: Clock,
    onEnded: (session: PipeSession) => void,
  ) {
    this.owner = options.owner;
    this.label = options.label;
    this.pid = proc.pid;
    this.#proc = proc;
    this.#bufferBytes = Math.max(1, Math.floor(options.bufferBytes));
    this.#size = options.size;
    this.startedAt = clock.now();
    if (options.listener !== undefined) this.listeners.add(options.listener);
    const writer = proc.stdin.getWriter();
    this.#writer = writer;
    // A shell that closes its stdin early must not leave an unhandled rejection behind.
    writer.closed.catch(() => undefined);

    // stdout and stderr have a decoder each: a multibyte character may be split in a chunk.
    const decoders = { out: new TextDecoder('utf-8'), err: new TextDecoder('utf-8') };
    const pumps = [
      pump(proc.stdout, (chunk) => {
        this.#push(chunk.length, decoders.out.decode(chunk, { stream: true }));
      }),
      pump(proc.stderr, (chunk) => {
        this.#push(chunk.length, decoders.err.decode(chunk, { stream: true }));
      }),
    ];
    this.ended = (async () => {
      const exit = await proc.exited;
      const drain = new AbortController();
      const drained = await Promise.race([
        Promise.all(pumps.map((p) => p.done)).then(() => true),
        clock.sleep(DRAIN_MS, drain.signal).then(
          () => false,
          () => true,
        ),
      ]);
      drain.abort();
      if (!drained) {
        // A descendant still holds a pipe: end the tree and keep what was read.
        await proc.killTree({ graceMs: 0 }).catch(() => undefined);
        await Promise.all(pumps.map((p) => p.cancel()));
      }
      const tail = decoders.out.decode() + decoders.err.decode();
      if (tail !== '') this.#push(0, tail);
      this.#exitCode = exit.code;
      this.#signal = exit.signal;
      this.#endedAt = clock.now();
      this.#state = 'exited';
      this.#endReason = this.#closeReason ?? (pumps.some((p) => p.broke()) ? 'failed' : 'exited');
      const info = this.info();
      onEnded(this);
      this.#emit({ kind: 'exit', info });
      this.listeners.clear();
      void writer.close().catch(() => undefined);
      return info;
    })();
  }

  get running(): boolean {
    return this.#state === 'running';
  }

  get endedAt(): number | null {
    return this.#endedAt;
  }

  info(): TerminalSessionInfo {
    const held = this.#chunks[0];
    return {
      id: this.id,
      owner: this.owner,
      label: this.label,
      pid: this.pid,
      state: this.#state,
      exitCode: this.#exitCode,
      signal: this.#signal,
      endReason: this.#endReason,
      cols: this.#size.cols,
      rows: this.#size.rows,
      pty: false,
      startedAt: this.startedAt,
      endedAt: this.#endedAt,
      outputBytes: this.#outputBytes,
      droppedBytes: held === undefined ? this.#outputBytes : held.offset,
    };
  }

  read(options: TerminalReadOptions): TerminalRead {
    const held = this.#chunks[0];
    const startOffset = held === undefined ? this.#outputBytes : held.offset;
    let text = this.#chunks.map((chunk) => chunk.text).join('');
    let from = startOffset;
    let truncated = false;
    const max = options.maxBytes;
    if (max !== undefined && Buffer.byteLength(text) > max) {
      // The end of the buffer, cut on a character boundary.
      let cut = Buffer.from(text)
        .subarray(-Math.max(0, Math.floor(max)))
        .toString('utf8');
      // A cut inside a character shows as a replacement char at the start: drop it.
      while (cut.startsWith('�')) cut = cut.slice(1);
      from += Buffer.byteLength(text) - Buffer.byteLength(cut);
      text = cut;
      truncated = true;
    }
    return { text, startOffset: from, endOffset: this.#outputBytes, truncated };
  }

  async write(data: string): Promise<void> {
    if (!this.running) throw new Conflict(`The terminal "${this.id}" has ended`);
    try {
      await this.#writer.write(Buffer.from(data, 'utf8'));
    } catch (error) {
      throw new Conflict(`The terminal "${this.id}" no longer takes input`, { cause: error });
    }
  }

  resize(size: TerminalSize): TerminalResizeResult {
    this.#size = size;
    return { cols: size.cols, rows: size.rows, applied: false };
  }

  async close(reason: CloseReason): Promise<TerminalSessionInfo> {
    if (this.running) {
      this.#closeReason ??= reason;
      await this.#proc.killTree({ graceMs: 0 }).catch(() => undefined);
    }
    return this.ended;
  }

  #push(rawBytes: number, text: string): void {
    const offset = this.#outputBytes;
    this.#outputBytes += rawBytes;
    if (text === '') return;
    const chunk: Chunk = { offset, bytes: Math.max(rawBytes, Buffer.byteLength(text)), text };
    if (chunk.bytes > this.#bufferBytes) {
      // One piece bigger than the whole buffer: keep its end.
      let tail = Buffer.from(text).subarray(-this.#bufferBytes).toString('utf8');
      while (tail.startsWith('�')) tail = tail.slice(1);
      const tailBytes = Buffer.byteLength(tail);
      chunk.offset = offset + (chunk.bytes - tailBytes);
      chunk.text = tail;
      chunk.bytes = tailBytes;
    }
    this.#chunks.push(chunk);
    this.#buffered += chunk.bytes;
    let dropped = false;
    while (this.#buffered > this.#bufferBytes && this.#chunks.length > 1) {
      const first = this.#chunks.shift();
      if (first === undefined) break;
      this.#buffered -= first.bytes;
      dropped = true;
    }
    if ((dropped || chunk.offset > offset) && !this.#cut) {
      this.#cut = true;
      this.#emit({ kind: 'buffer_cut' });
    }
    this.#emit({ kind: 'output', offset, data: text });
  }

  #emit(event: TerminalSessionEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A listener that throws loses that event; the session and the others go on.
      }
    }
  }
}

/**
 * The `pipe` adapter of the `TerminalSession` port (plan of Phase 12, P13a). [proposta] Each session
 * is a child process under the {@link ProcessLauncher} with pipes for stdin, stdout and stderr, and
 * no pseudo-terminal: lines go in, lines come out (stdout and stderr merged in the order they
 * arrive), what is typed is not echoed, and a full-screen program does not work. `resize` is
 * accepted and changes nothing. No native dependency; a `pty` adapter can sit behind the same port.
 *
 * The recent output is kept in memory, up to `bufferBytes` per session; older output is dropped
 * (`droppedBytes` says how much). It is never written to a log or an event.
 */
export class PipeTerminalSession implements TerminalSessionPort {
  readonly id = 'pipe';
  readonly implements = {
    port: 'TerminalSession',
    range: `^${TERMINAL_SESSION_PORT_VERSION}`,
  } as const;
  readonly #o: PipeTerminalOptions;
  readonly #sessions = new Map<string, PipeSession>();

  constructor(options: PipeTerminalOptions) {
    this.#o = options;
  }

  capabilities(): TerminalSessionCapabilities {
    return { pty: false, resize: false };
  }

  async open(options: TerminalOpenOptions): Promise<TerminalSessionInfo> {
    let proc: LaunchedProcess;
    try {
      proc = await this.#o.launcher.launch(options.launch);
    } catch (error) {
      if (error instanceof AdapterUnavailable) throw error;
      throw new AdapterUnavailable('The terminal process could not be started', { cause: error });
    }
    const session = new PipeSession(options, proc, this.#o.clock, () => {
      this.#prune();
    });
    this.#sessions.set(session.id, session);
    return session.info();
  }

  async write(id: string, data: string): Promise<void> {
    await this.#session(id).write(data);
  }

  resize(id: string, size: TerminalSize): Promise<TerminalResizeResult> {
    return Promise.resolve(this.#session(id).resize(size));
  }

  close(id: string, reason: CloseReason = 'closed'): Promise<TerminalSessionInfo> {
    return this.#session(id).close(reason);
  }

  get(id: string): TerminalSessionInfo | undefined {
    return this.#sessions.get(id)?.info();
  }

  list(filter?: { readonly owner?: string }): readonly TerminalSessionInfo[] {
    const all = [...this.#sessions.values()];
    return all
      .filter((session) => filter?.owner === undefined || session.owner === filter.owner)
      .map((session) => session.info());
  }

  read(id: string, options: TerminalReadOptions = {}): TerminalRead {
    return this.#session(id).read(options);
  }

  subscribe(id: string, listener: TerminalListener): () => void {
    const session = this.#session(id);
    if (!session.running) return () => undefined;
    session.listeners.add(listener);
    return () => {
      session.listeners.delete(listener);
    };
  }

  async closeAll(reason: CloseReason = 'daemon_stop'): Promise<void> {
    const running = [...this.#sessions.values()].filter((session) => session.running);
    await Promise.allSettled(running.map((session) => session.close(reason)));
  }

  #session(id: string): PipeSession {
    const session = this.#sessions.get(id);
    if (session === undefined) throw new NotFound(`There is no terminal "${id}"`);
    return session;
  }

  /** Drops the oldest ended sessions beyond `keepExited`. */
  #prune(): void {
    const keep = this.#o.keepExited ?? DEFAULT_KEEP_EXITED;
    const ended = [...this.#sessions.values()]
      .filter((session) => !session.running)
      .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
    for (const session of ended.slice(0, Math.max(0, ended.length - keep))) {
      this.#sessions.delete(session.id);
    }
  }
}
