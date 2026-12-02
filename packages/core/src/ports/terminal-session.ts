// SPDX-License-Identifier: MPL-2.0
import type { Adapter } from './adapter.js';
import type { LaunchOptions } from './process-launcher.js';

/** Semver of the `TerminalSession` port contract (architecture 5.18, "Versão dos contratos"). */
export const TERMINAL_SESSION_PORT_VERSION = '0.1.0';

/** The size of a terminal, in character cells. */
export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

/**
 * What an adapter can do on this machine. `pty`: the shell has a pseudo-terminal (it echoes what
 * is typed, runs full-screen programs, and learns the size). `resize`: `resize` changes something
 * for the shell; with `false` the call is accepted and has no effect. The `pipe` adapter has
 * neither: a child process with pipes for stdin, stdout and stderr. [proposta]
 */
export interface TerminalSessionCapabilities {
  readonly pty: boolean;
  readonly resize: boolean;
}

export type TerminalSessionState = 'running' | 'exited';

/**
 * Why a session ended, as the adapter knows it. `exited`: the shell ended by itself; `closed`:
 * `close` was called; `timeout` and `daemon_stop` are `close` with that reason; `failed`: the
 * pipes broke before the shell ended.
 */
export type TerminalEndReason = 'exited' | 'closed' | 'timeout' | 'daemon_stop' | 'failed';

/** One session, as `open`, `get` and `list` report it. A snapshot: it does not change after. */
export interface TerminalSessionInfo {
  readonly id: string;
  /** Who the session belongs to (the scenario id): `list` filters by it. */
  readonly owner: string;
  /** A name to show. */
  readonly label: string;
  readonly pid: number;
  readonly state: TerminalSessionState;
  /** `null` while it runs, and when a signal ended it. */
  readonly exitCode: number | null;
  readonly signal: string | null;
  /** Set once `state` is `exited`. */
  readonly endReason: TerminalEndReason | null;
  readonly cols: number;
  readonly rows: number;
  readonly pty: boolean;
  /** Epoch milliseconds, from the adapter's clock. */
  readonly startedAt: number;
  /** When it ended (epoch ms), or `null` while it runs. */
  readonly endedAt: number | null;
  /** Everything it printed so far, in bytes. */
  readonly outputBytes: number;
  /** The part of `outputBytes` that the recent buffer no longer holds. */
  readonly droppedBytes: number;
}

/** What a listener hears from a session. */
export type TerminalSessionEvent =
  /** `offset` is the number of bytes the session printed before `data` (stdout and stderr merged). */
  | { readonly kind: 'output'; readonly offset: number; readonly data: string }
  /** Said once, the first time the recent buffer is full and drops its oldest part. */
  | { readonly kind: 'buffer_cut' }
  /** Said once, after the last `output`. */
  | { readonly kind: 'exit'; readonly info: TerminalSessionInfo };

export type TerminalListener = (event: TerminalSessionEvent) => void;

export interface TerminalOpenOptions {
  /** The scenario id. */
  readonly owner: string;
  readonly label: string;
  /**
   * What to run. The caller applied the sandbox to it already (`CommandConfiner`): the adapter
   * runs the command as it is given and never adds, nor removes, confinement.
   */
  readonly launch: LaunchOptions;
  readonly size: TerminalSize;
  /** How many bytes of the recent output the session keeps for `read`. */
  readonly bufferBytes: number;
  /** Hears the session from its first byte, so a shell that ends at once is not missed. */
  readonly listener?: TerminalListener;
}

/** What `read` returns: the recent output, as text. */
export interface TerminalRead {
  readonly text: string;
  /** The offset of the first byte of `text`. Above 0 when older output was dropped. */
  readonly startOffset: number;
  /** The offset after the last byte of `text` (what the session printed so far). */
  readonly endOffset: number;
  /** `text` is only the last part of what the buffer holds (`maxBytes` cut it). */
  readonly truncated: boolean;
}

export interface TerminalReadOptions {
  /** The most bytes of the end of the buffer to return. Default: all that the buffer holds. */
  readonly maxBytes?: number;
}

export interface TerminalResizeResult extends TerminalSize {
  /** The shell was told the new size. `false` when the adapter has no pseudo-terminal. */
  readonly applied: boolean;
}

/**
 * Shells the Producer types into, and the Actors read (architecture section 10; plan of Phase 12,
 * P13a). Sessions live in the adapter, not in a socket: a client that leaves and comes back finds
 * them, with the recent output. [proposta] The port is not in the table of 5.18 yet; it is the one
 * the plan asks for. A `pty` adapter (pseudo-terminal) can be added behind the same port without
 * touching its callers; none of this phase has one.
 *
 * Contract:
 * - `open` rejects with `AdapterUnavailable` when the process cannot be started.
 * - `write`, `resize`, `close` and `read` reject (or throw) with `NotFound` for an id the adapter
 *   does not hold. `write` rejects with `Conflict` for a session that ended.
 * - `close` ends the whole process tree, waits for it, and resolves with the final info. On a
 *   session that already ended it resolves with that info.
 * - A session that ended stays in `list` and `read` until the adapter drops it (it keeps a few).
 * - `subscribe` never replays: a client that wants the past calls `read` first. The two together
 *   may repeat a few bytes; `offset` tells them apart.
 * - Nothing here logs what the shell printed.
 */
export interface TerminalSessionPort extends Adapter {
  capabilities(): TerminalSessionCapabilities;
  open(options: TerminalOpenOptions): Promise<TerminalSessionInfo>;
  write(id: string, data: string): Promise<void>;
  resize(id: string, size: TerminalSize): Promise<TerminalResizeResult>;
  close(
    id: string,
    reason?: Exclude<TerminalEndReason, 'exited' | 'failed'>,
  ): Promise<TerminalSessionInfo>;
  get(id: string): TerminalSessionInfo | undefined;
  list(filter?: { readonly owner?: string }): readonly TerminalSessionInfo[];
  read(id: string, options?: TerminalReadOptions): TerminalRead;
  subscribe(id: string, listener: TerminalListener): () => void;
  /** Ends every running session (the daemon is stopping). Never rejects. */
  closeAll(reason?: Exclude<TerminalEndReason, 'exited' | 'failed'>): Promise<void>;
}
