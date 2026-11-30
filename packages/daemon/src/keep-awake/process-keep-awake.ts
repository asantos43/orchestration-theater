// SPDX-License-Identifier: MPL-2.0
import { tmpdir } from 'node:os';
import {
  KEEP_AWAKE_PORT_VERSION,
  KeepAwakeUnavailable,
  type AcquireOptions,
  type Clock,
  type KeepAwake,
  type KeepAwakeHandle,
  type LaunchedProcess,
  type ProcessExit,
  type ProcessLauncher,
} from '@otheater/core';
import {
  isKeepAwakePlatform,
  KEEP_AWAKE_ADAPTER_IDS,
  keepAwakeCommandFor,
  type KeepAwakeCommand,
} from './commands.js';

/** How much of the end of the child's stderr is kept to explain a refusal. */
const STDERR_TAIL_BYTES = 400;
/** How long, after the child ended, the daemon waits for the last of its stderr. */
const STDERR_SETTLE_MS = 250;
/** Longest detail the adapter puts in a message. */
const DETAIL_MAX = 300;

export interface ProcessKeepAwakeOptions {
  readonly launcher: ProcessLauncher;
  readonly clock: Clock;
  /** The system of the daemon (`process.platform`); the adapter picks its command from it. */
  readonly platform: string;
  /** The pid `caffeinate -w` and the Windows script wait for: the daemon's own. */
  readonly daemonPid: number;
  /** `schedule.keep_awake_startup_check` in ms: how long the child is watched after it starts (`0`: not at all). */
  readonly startupCheckMs: number;
  /** `schedule.keep_awake_release_grace` in ms: the `graceMs` of `killTree` when the hold is given back. */
  readonly releaseGraceMs: number;
  /** The environment the child's variables come from. Default `process.env`. */
  readonly parentEnv?: NodeJS.ProcessEnv;
  /** Absolute working directory of the child. Default: the temporary directory of the system. */
  readonly cwd?: string;
}

/**
 * The adapter of the `KeepAwake` port that every platform shares: it starts the system command of
 * `commands.ts` as a child through the `ProcessLauncher` (an argument array, the environment cut to
 * what the command needs, no shell) and keeps it alive as long as the hold lasts. `release` ends
 * the whole tree, so what the command started (the `sleep` of `systemd-inhibit`) goes with it.
 *
 * Nothing here throws to the caller except {@link KeepAwakeUnavailable}: a missing command
 * (`command_missing`), a command that could not start (`start_failed`) and a child that ended
 * within `startupCheckMs` (`exited_early`). A child that ends later is told to `onLost`.
 */
export class ProcessKeepAwake implements KeepAwake {
  readonly id: string;
  readonly implements = { port: 'KeepAwake', range: `^${KEEP_AWAKE_PORT_VERSION}` } as const;
  readonly #o: ProcessKeepAwakeOptions;

  constructor(options: ProcessKeepAwakeOptions) {
    this.#o = options;
    this.id = isKeepAwakePlatform(options.platform)
      ? KEEP_AWAKE_ADAPTER_IDS[options.platform]
      : 'none';
  }

  async acquire(reason: string, options: AcquireOptions = {}): Promise<KeepAwakeHandle> {
    let command: KeepAwakeCommand | undefined;
    try {
      command = keepAwakeCommandFor(this.#o.platform, reason, this.#o.daemonPid);
    } catch (error) {
      throw new KeepAwakeUnavailable('start_failed', errorText(error), { cause: error });
    }
    if (command === undefined) {
      throw new KeepAwakeUnavailable(
        'unsupported_platform',
        `there is no way to keep ${this.#o.platform} awake`,
      );
    }
    const child = await this.#start(command);
    const stderr = drain(child.stderr, STDERR_TAIL_BYTES);
    drain(child.stdout, 0);
    child.stdin.close().catch(() => undefined);

    if (this.#o.startupCheckMs > 0) {
      const exit = await this.#exitedWithin(child, this.#o.startupCheckMs);
      if (exit !== undefined) {
        await this.#settleStderr(stderr.done);
        await child.killTree({ graceMs: this.#o.releaseGraceMs }).catch(() => undefined);
        const detail = `${command.cmd} ended at once (${describeExit(exit)})${tailOf(stderr.tail())}`;
        // `systemd-inhibit` runs `tail`: when `tail` is not there it ends at once and says so.
        throw new KeepAwakeUnavailable(
          reportsMissingCommand(exit, stderr.tail()) ? 'command_missing' : 'exited_early',
          detail,
        );
      }
    }
    return new ProcessHold(child, command, this.#o.releaseGraceMs, options.onLost, stderr.tail);
  }

  /** Launches the command; a rejection of the launcher becomes `command_missing` or `start_failed`. */
  async #start(command: KeepAwakeCommand): Promise<LaunchedProcess> {
    try {
      return await this.#o.launcher.launch({
        cmd: command.cmd,
        args: command.args,
        cwd: this.#o.cwd ?? tmpdir(),
        env: pickEnv(this.#o.parentEnv ?? process.env, command.envNames, this.#o.platform),
      });
    } catch (error) {
      const missing = isMissingCommand(error);
      throw new KeepAwakeUnavailable(
        missing ? 'command_missing' : 'start_failed',
        missing
          ? `${command.cmd} is not installed or not on the PATH`
          : `${command.cmd} could not start: ${errorText(error)}`,
        { cause: error },
      );
    }
  }

  /** The exit of `child` if it comes within `ms` of this clock, else `undefined`. */
  async #exitedWithin(child: LaunchedProcess, ms: number): Promise<ProcessExit | undefined> {
    const stop = new AbortController();
    try {
      return await Promise.race([
        child.exited,
        this.#o.clock.sleep(ms, stop.signal).then(
          () => undefined,
          () => undefined,
        ),
      ]);
    } finally {
      stop.abort();
    }
  }

  /** Gives the end of stderr a moment to arrive, without waiting for a stream that never ends. */
  async #settleStderr(done: Promise<void>): Promise<void> {
    const stop = new AbortController();
    try {
      await Promise.race([
        done,
        this.#o.clock.sleep(STDERR_SETTLE_MS, stop.signal).catch(() => undefined),
      ]);
    } finally {
      stop.abort();
    }
  }
}

/** One hold: the child that keeps the machine awake. */
class ProcessHold implements KeepAwakeHandle {
  readonly #child: LaunchedProcess;
  readonly #graceMs: number;
  #releasing: Promise<void> | undefined;

  constructor(
    child: LaunchedProcess,
    command: KeepAwakeCommand,
    graceMs: number,
    onLost: ((detail: string) => void) | undefined,
    stderrTail: () => string,
  ) {
    this.#child = child;
    this.#graceMs = graceMs;
    void child.exited.then((exit) => {
      // `release` sets `#releasing` before it kills, so a hold that is given back is never "lost".
      if (this.#releasing !== undefined) return;
      try {
        onLost?.(`${command.cmd} ended by itself (${describeExit(exit)})${tailOf(stderrTail())}`);
      } catch {
        // The caller's callback is not allowed to break the adapter.
      }
    });
  }

  release(): Promise<void> {
    this.#releasing ??= this.#child.killTree({ graceMs: this.#graceMs }).then(
      () => undefined,
      () => undefined,
    );
    return this.#releasing;
  }
}

/** Reads a stream to its end, keeping the last `keep` bytes (`0`: throw everything away). Never rejects. */
function drain(
  stream: ReadableStream<Uint8Array>,
  keep: number,
): { tail: () => string; done: Promise<void> } {
  let kept = new Uint8Array(0);
  const done = (async (): Promise<void> => {
    const reader = stream.getReader();
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) return;
        if (keep === 0) continue;
        const joined = new Uint8Array(kept.length + chunk.value.length);
        joined.set(kept);
        joined.set(chunk.value, kept.length);
        kept = joined.length > keep ? joined.slice(joined.length - keep) : joined;
      }
    } catch {
      // A stream that fails is a stream that ended.
    } finally {
      reader.releaseLock();
    }
  })();
  return { tail: () => new TextDecoder().decode(kept), done };
}

/** The variables `names` that the parent has, by the same name (any case on Windows). */
export function pickEnv(
  parent: NodeJS.ProcessEnv,
  names: readonly string[],
  platform: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  const lowerToActual = new Map<string, string>();
  if (platform === 'win32') {
    for (const key of Object.keys(parent)) lowerToActual.set(key.toLowerCase(), key);
  }
  for (const name of names) {
    const key = platform === 'win32' ? (lowerToActual.get(name.toLowerCase()) ?? name) : name;
    const value = parent[key];
    if (value !== undefined && !value.includes('\0')) env[key] = value;
  }
  return env;
}

/** Whether the launcher's rejection means "there is no such command". */
function isMissingCommand(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; current !== undefined && depth < 5; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    const { code, message, cause } = current as {
      code?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (code === 'ENOENT') return true;
    if (typeof message === 'string' && /\bENOENT\b|not found/i.test(message)) return true;
    current = cause;
  }
  return false;
}

/** Whether a child that ended at once did so because a command it runs is not there (shell codes 126/127, or its stderr). */
function reportsMissingCommand(exit: ProcessExit, stderr: string): boolean {
  if (exit.code === 127) return true;
  return /No such file or directory|command not found|not found in PATH/i.test(stderr);
}

function describeExit(exit: ProcessExit): string {
  if (exit.signal !== null) return `signal ${exit.signal}`;
  return `exit code ${exit.code === null ? 'unknown' : String(exit.code)}`;
}

/** What stderr said, as `: text` to append to a message (empty when it said nothing). */
function tailOf(text: string): string {
  const clean = sanitizeDetail(text);
  return clean.length === 0 ? '' : `: ${clean}`;
}

function sanitizeDetail(text: string): string {
  const clean = text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  return clean.length <= DETAIL_MAX ? clean : `${clean.slice(0, DETAIL_MAX - 1)}…`;
}

function errorText(error: unknown): string {
  return sanitizeDetail(error instanceof Error ? error.message : String(error));
}

/** Builds the adapter of this platform from the pieces the daemon has (see `createKeepAwakeManager`). */
export function createProcessKeepAwake(options: ProcessKeepAwakeOptions): ProcessKeepAwake {
  return new ProcessKeepAwake(options);
}
