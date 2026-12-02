// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  Conflict,
  InvalidInput,
  NotFound,
  PermissionDenied,
  type Clock,
  type LaunchOptions,
  type Store,
  type TerminalListener,
  type TerminalRead,
  type TerminalSessionInfo,
  type TerminalSessionPort,
  type TerminalSize,
} from '@otheater/core';
import {
  TERMINAL_DEFAULT_COLS,
  TERMINAL_DEFAULT_ROWS,
  type DaemonEventPayloads,
  type DaemonEventType,
  type TerminalDenialReason,
  type TerminalInfo,
  type TerminalOrigin,
} from '@otheater/protocol';
import type { Logger } from '../logger.js';
import type { CommandConfiner } from '../sandbox-wiring.js';
import type { SituationCorrelation, SituationSink } from '../situations.js';
import type { AppTerminalMode, TerminalSessionConfig } from '../shell-config.js';

/**
 * The terminals of the Producer's panel and of the Actors' `terminal_run` (architecture section 10;
 * plan of Phase 12, P13a). [proposta] It is the policy over a {@link TerminalSessionPort}: whether a
 * session may open (`app.terminal`, the launcher, the sandbox, the limit of the scenario), under
 * which confinement it runs, who it belongs to, and the events that tell what happened. The
 * adapter only runs processes.
 *
 * - `app.terminal: off` refuses every session; `sandbox` (default) confines the shell with the
 *   sandbox of the project and, when the machine has none, REFUSES (`terminal.denied` with
 *   `no_sandbox`): the terminal never falls back to running unconfined. `host` runs as the user of
 *   the daemon (the Producer chose it).
 * - Every refusal is an error for the caller and a `terminal.denied` event.
 * - No event carries what the terminal printed or what was typed into it.
 */

/** What the service reads on every call, so a change of the configuration applies to the next one. */
export interface TerminalSettings {
  readonly mode: AppTerminalMode;
  readonly session: TerminalSessionConfig;
}

export interface TerminalServiceOptions {
  readonly store: Pick<Store, 'scenarios' | 'scenarioRepos'>;
  readonly clock: Clock;
  /** `undefined` on a platform with no process launcher: every session is refused. */
  readonly adapter: TerminalSessionPort | undefined;
  /** The sandbox of layer 3; `undefined` when there is none (`app.terminal: sandbox` then refuses). */
  readonly confine: CommandConfiner | undefined;
  /** The environment of a shell: `tools.env_inherit` and `tools.env_allow` over the daemon's. */
  readonly env: () => Readonly<Record<string, string>>;
  readonly settings: () => TerminalSettings;
  readonly situations?: SituationSink | undefined;
  readonly logger: Logger;
  readonly platform?: NodeJS.Platform;
}

export interface OpenTerminalRequest {
  readonly scenarioId: string;
  readonly origin: TerminalOrigin;
  /** A name to show: `shell`, or the role of the Actor. */
  readonly label: string;
  readonly size?: TerminalSize | undefined;
  /** The program and its arguments. Default: the shell of `terminal.session.shell`. */
  readonly argv?: readonly string[] | undefined;
  /** Absolute. Default: the first repository of the scenario, or its folder. */
  readonly cwd?: string | undefined;
  /** An Actor's session: its role and the ids the events correlate. */
  readonly role?: string | undefined;
  readonly playId?: string | undefined;
  readonly attemptId?: string | undefined;
  /** Ends the session at this limit (`reason: timeout`); `null` or `undefined`: no limit. */
  readonly timeoutMs?: number | null | undefined;
  readonly listener?: TerminalListener | undefined;
}

interface Meta {
  readonly origin: TerminalOrigin;
  readonly place: 'sandbox' | 'host';
  resizeIgnoredTold: boolean;
}

/** The shell a session runs when `terminal.session.shell` is empty. */
export function defaultShell(platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'win32' ? ['cmd.exe', '/d', '/q'] : ['/bin/sh'];
}

/** `{cols, rows}` the client asked for, or the default size. */
function sizeOf(size: TerminalSize | undefined): TerminalSize {
  return size ?? { cols: TERMINAL_DEFAULT_COLS, rows: TERMINAL_DEFAULT_ROWS };
}

export class TerminalService {
  readonly #o: TerminalServiceOptions;
  readonly #meta = new Map<string, Meta>();
  #closing = false;

  constructor(options: TerminalServiceOptions) {
    this.#o = options;
  }

  /** Whether the daemon can run a terminal at all (`app.terminal` is not `off` and a launcher exists). */
  available(): boolean {
    return this.#o.adapter !== undefined && this.#o.settings().mode !== 'off';
  }

  /** How many sessions of the scenario are running. */
  runningIn(scenarioId: string): number {
    const adapter = this.#o.adapter;
    if (adapter === undefined) return 0;
    return adapter.list({ owner: scenarioId }).filter((info) => info.state === 'running').length;
  }

  /**
   * Opens a session and returns it. Refuses with a core error, after a `terminal.denied` event,
   * when `app.terminal` is `off`, when the daemon is stopping, when the platform has no launcher,
   * when the scenario does not exist, when `app.terminal: sandbox` has no sandbox, and when
   * `terminal.session.max_sessions` are already running in the scenario.
   */
  async open(request: OpenTerminalRequest): Promise<TerminalInfo> {
    const o = this.#o;
    const { scenarioId, origin } = request;
    const { mode, session } = o.settings();
    if (mode === 'off') {
      this.#deny(request, 'app_terminal_off');
      throw new PermissionDenied('The terminal is off (app.terminal: off)');
    }
    if (this.#closing) throw new AdapterUnavailable('The daemon is stopping');
    const adapter = o.adapter;
    if (adapter === undefined) {
      this.#deny(request, 'no_launcher');
      throw new AdapterUnavailable(
        'This platform has no process launcher, so there is no terminal',
      );
    }
    const scenario = await o.store.scenarios.get(scenarioId);
    if (scenario === undefined) {
      this.#deny(request, 'not_found');
      throw new NotFound(`There is no scenario "${scenarioId}"`);
    }
    if (mode === 'sandbox' && o.confine === undefined) {
      this.#deny(request, 'no_sandbox');
      throw new AdapterUnavailable(
        'app.terminal is sandbox but no sandbox is available; the terminal does not run unconfined (set app.terminal: host to run it on the host)',
      );
    }
    if (this.runningIn(scenarioId) >= session.max_sessions) {
      this.#deny(request, 'too_many');
      throw new Conflict(
        `${String(session.max_sessions)} terminals are already running in this scenario (terminal.session.max_sessions)`,
      );
    }
    const cwd =
      request.cwd ?? (await o.store.scenarioRepos.list(scenarioId))[0]?.path ?? scenario.folder;
    const size = sizeOf(request.size);
    const argv =
      request.argv ?? (session.shell.length > 0 ? session.shell : defaultShell(o.platform));
    const [cmd, ...args] = argv;
    if (cmd === undefined) throw new InvalidInput('The terminal has no program to run');
    const launch: LaunchOptions = {
      cmd,
      args,
      cwd,
      env: {
        TERM: 'dumb',
        NO_COLOR: '1',
        COLUMNS: String(size.cols),
        LINES: String(size.rows),
        ...o.env(),
      },
    };
    let wrapped = launch;
    if (mode === 'sandbox' && o.confine !== undefined) {
      try {
        wrapped = await o.confine(launch, cwd);
      } catch (error) {
        this.#deny(request, 'no_sandbox');
        throw new AdapterUnavailable(
          'The sandbox could not wrap the terminal; it does not run unconfined',
          { cause: error },
        );
      }
    }
    const place = mode === 'host' ? 'host' : 'sandbox';
    // The events of a session that ends at once must come after `terminal.opened`.
    let opened = false;
    let early: TerminalSessionInfo | undefined;
    let timer: AbortController | undefined;
    const onEvent: TerminalListener = (event) => {
      if (event.kind === 'buffer_cut') {
        this.#record('terminal.degraded', { scenarioId, reason: 'buffer_cut' }, request);
      } else if (event.kind === 'exit') {
        timer?.abort();
        if (opened) this.#closed(request, event.info);
        else early = event.info;
      }
      if (event.kind !== 'buffer_cut') request.listener?.(event);
    };
    const info = await adapter.open({
      owner: scenarioId,
      label: request.label,
      launch: wrapped,
      size,
      bufferBytes: session.buffer_size,
      listener: onEvent,
    });
    this.#meta.set(info.id, { origin, place, resizeIgnoredTold: false });
    this.#record(
      'terminal.opened',
      {
        scenarioId,
        terminalId: info.id,
        origin,
        ...(request.role === undefined ? {} : { role: request.role }),
        ...(request.attemptId === undefined ? {} : { attemptId: request.attemptId }),
        place,
        adapter: session.adapter,
        pty: info.pty,
        cols: info.cols,
        rows: info.rows,
      },
      request,
    );
    opened = true;
    if (early !== undefined) this.#closed(request, early);
    else if (request.timeoutMs !== undefined && request.timeoutMs !== null) {
      timer = new AbortController();
      void o.clock.sleep(request.timeoutMs, timer.signal).then(
        () => adapter.close(info.id, 'timeout').catch(() => undefined),
        () => undefined,
      );
    }
    // The daemon began to stop while the process was starting: it does not outlive it.
    if (this.#isClosing()) await adapter.close(info.id, 'daemon_stop').catch(() => undefined);
    return this.#view(adapter.get(info.id) ?? info);
  }

  /** The sessions of the scenario, the oldest first. */
  list(scenarioId: string): TerminalInfo[] {
    const adapter = this.#o.adapter;
    if (adapter === undefined) return [];
    const infos = adapter.list({ owner: scenarioId });
    const alive = new Set(adapter.list().map((info) => info.id));
    for (const id of this.#meta.keys()) if (!alive.has(id)) this.#meta.delete(id);
    return infos.map((info) => this.#view(info)).sort((a, b) => a.startedAt - b.startedAt);
  }

  /** One session of the scenario. Throws `NotFound` (and says `terminal.denied`) for any other. */
  get(scenarioId: string, terminalId: string, origin: TerminalOrigin = 'producer'): TerminalInfo {
    return this.#view(this.#owned(scenarioId, terminalId, origin));
  }

  /** The recent output of a session of the scenario. */
  read(
    scenarioId: string,
    terminalId: string,
    maxBytes?: number,
    origin: TerminalOrigin = 'producer',
  ): TerminalRead {
    this.#owned(scenarioId, terminalId, origin);
    const adapter = this.#adapter();
    return adapter.read(terminalId, maxBytes === undefined ? {} : { maxBytes });
  }

  /** Hears a session of the scenario. Returns the function that stops it. */
  subscribe(scenarioId: string, terminalId: string, listener: TerminalListener): () => void {
    this.#owned(scenarioId, terminalId, 'producer');
    return this.#adapter().subscribe(terminalId, listener);
  }

  /** Text for the stdin of a session. `Conflict` (and `terminal.denied` `exited`) when it ended. */
  async write(scenarioId: string, terminalId: string, data: string): Promise<void> {
    const info = this.#owned(scenarioId, terminalId, 'producer');
    if (info.state === 'exited') {
      this.#deny({ scenarioId, origin: 'producer' }, 'exited', terminalId);
      throw new Conflict(`The terminal "${terminalId}" has ended`);
    }
    try {
      await this.#adapter().write(terminalId, data);
    } catch (error) {
      if (error instanceof Conflict)
        this.#deny({ scenarioId, origin: 'producer' }, 'exited', terminalId);
      throw error;
    }
  }

  /** Tells the shell its new size, when the adapter can. `applied` says whether it did. */
  async resize(
    scenarioId: string,
    terminalId: string,
    size: TerminalSize,
  ): Promise<{ cols: number; rows: number; applied: boolean }> {
    this.#owned(scenarioId, terminalId, 'producer');
    const result = await this.#adapter().resize(terminalId, size);
    const meta = this.#meta.get(terminalId);
    if (!result.applied && meta !== undefined && !meta.resizeIgnoredTold) {
      meta.resizeIgnoredTold = true;
      this.#record(
        'terminal.degraded',
        { scenarioId, terminalId, reason: 'resize_ignored' },
        { scenarioId },
      );
    }
    return { cols: result.cols, rows: result.rows, applied: result.applied };
  }

  /** Ends a session (the whole tree of the shell) and waits for it. */
  async close(scenarioId: string, terminalId: string): Promise<TerminalInfo> {
    this.#owned(scenarioId, terminalId, 'producer');
    return this.#view(await this.#adapter().close(terminalId, 'closed'));
  }

  /**
   * Waits until the session ends, or `ms` pass, or `signal` aborts, and returns the session as it
   * is then. Never rejects.
   */
  async waitForExit(
    scenarioId: string,
    terminalId: string,
    ms: number,
    signal?: AbortSignal,
  ): Promise<TerminalInfo> {
    const adapter = this.#adapter();
    this.#owned(scenarioId, terminalId, 'producer');
    const ended = Promise.withResolvers<undefined>();
    const stop =
      adapter.get(terminalId)?.state === 'running'
        ? adapter.subscribe(terminalId, (event) => {
            if (event.kind === 'exit') ended.resolve(undefined);
          })
        : () => undefined;
    if (adapter.get(terminalId)?.state !== 'running') ended.resolve(undefined);
    const wait = new AbortController();
    const onAbort = (): void => {
      wait.abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await Promise.race([
        ended.promise,
        this.#o.clock.sleep(ms, wait.signal).catch(() => undefined),
        ...(signal?.aborted === true ? [Promise.resolve()] : []),
      ]);
    } finally {
      wait.abort();
      signal?.removeEventListener('abort', onAbort);
      stop();
    }
    const info = adapter.get(terminalId);
    if (info === undefined) throw new NotFound(`There is no terminal "${terminalId}"`);
    return this.#view(info);
  }

  /** Ends every session (the daemon is stopping). Never rejects. */
  async closeAll(): Promise<void> {
    this.#closing = true;
    await this.#o.adapter?.closeAll('daemon_stop').catch((error: unknown) => {
      this.#o.logger.warn({ err: error }, 'the terminal sessions did not all end cleanly');
    });
  }

  /** Records `terminal.degraded` for a socket that fell behind (the socket layer calls it). */
  recordSlowClient(scenarioId: string): void {
    this.#record('terminal.degraded', { scenarioId, reason: 'slow_client' }, { scenarioId });
  }

  /** Records that a terminal tool or socket was refused (the other layers call it). */
  deny(
    scenarioId: string,
    origin: TerminalOrigin,
    reason: TerminalDenialReason,
    detail: { terminalId?: string; tool?: string } = {},
  ): void {
    this.#deny({ scenarioId, origin }, reason, detail.terminalId, detail.tool);
  }

  /** The info of the port as the API shows it. */
  view(info: TerminalSessionInfo): TerminalInfo {
    return this.#view(info);
  }

  #adapter(): TerminalSessionPort {
    const adapter = this.#o.adapter;
    if (adapter === undefined) {
      throw new AdapterUnavailable(
        'This platform has no process launcher, so there is no terminal',
      );
    }
    return adapter;
  }

  /** Read apart: `closeAll` may flip it while `open` waits for the process to start. */
  #isClosing(): boolean {
    return this.#closing;
  }

  #owned(scenarioId: string, terminalId: string, origin: TerminalOrigin): TerminalSessionInfo {
    const info = this.#o.adapter?.get(terminalId);
    if (info?.owner !== scenarioId) {
      this.#deny({ scenarioId, origin }, 'not_found', terminalId);
      throw new NotFound(`There is no terminal "${terminalId}" in this scenario`);
    }
    return info;
  }

  #view(info: TerminalSessionInfo): TerminalInfo {
    const meta = this.#meta.get(info.id);
    return {
      id: info.id,
      scenarioId: info.owner,
      origin: meta?.origin ?? 'producer',
      label: info.label,
      state: info.state,
      exitCode: info.exitCode,
      signal: info.signal,
      cols: info.cols,
      rows: info.rows,
      pty: info.pty,
      place: meta?.place ?? 'sandbox',
      startedAt: info.startedAt,
      outputBytes: info.outputBytes,
    };
  }

  #closed(
    correlation: {
      scenarioId: string;
      origin: TerminalOrigin;
      playId?: string | undefined;
      attemptId?: string | undefined;
    },
    info: TerminalSessionInfo,
  ): void {
    this.#record(
      'terminal.closed',
      {
        scenarioId: correlation.scenarioId,
        terminalId: info.id,
        origin: correlation.origin,
        reason: info.endReason ?? 'exited',
        exitCode: info.exitCode,
        signal: info.signal,
        durationMs: Math.max(0, (info.endedAt ?? info.startedAt) - info.startedAt),
        outputBytes: info.outputBytes,
        droppedBytes: info.droppedBytes,
      },
      correlation,
    );
  }

  #deny(
    request: {
      scenarioId: string;
      origin: TerminalOrigin;
      playId?: string | undefined;
      attemptId?: string | undefined;
    },
    reason: TerminalDenialReason,
    terminalId?: string,
    tool?: string,
  ): void {
    this.#record(
      'terminal.denied',
      {
        scenarioId: request.scenarioId,
        origin: request.origin,
        reason,
        ...(terminalId === undefined ? {} : { terminalId }),
        ...(tool === undefined ? {} : { tool }),
      },
      request,
    );
    this.#o.logger.warn(
      { scenarioId: request.scenarioId, reason, terminalId, tool },
      'a terminal request was refused',
    );
  }

  #record<T extends DaemonEventType>(
    type: T,
    payload: DaemonEventPayloads[T],
    correlation: SituationCorrelation,
  ): void {
    this.#o.situations?.record(type, payload, {
      scenarioId: correlation.scenarioId,
      playId: correlation.playId,
      attemptId: correlation.attemptId,
    });
  }
}
