// SPDX-License-Identifier: MPL-2.0
import type { Clock, ProcessLauncher } from '@otheater/core';
import type { SituationSink } from '../situations.js';
import { isKeepAwakePlatform } from './commands.js';
import { KeepAwakeManager } from './manager.js';
import { createProcessKeepAwake } from './process-keep-awake.js';
import type { KeepAwakeMode } from './settings.js';

export * from './commands.js';
export * from './manager.js';
export * from './process-keep-awake.js';
export * from './settings.js';

export interface CreateKeepAwakeManagerOptions {
  /** `process.platform`. */
  readonly platform: string;
  /** The daemon's pid (`process.pid`): `caffeinate -w` and the Windows script end with it. */
  readonly daemonPid: number;
  /** `schedule.keep_awake`, as a getter so the key can change with the daemon running. */
  readonly mode: () => KeepAwakeMode;
  /** `schedule.keep_awake_startup_check`, in ms. */
  readonly startupCheckMs: number;
  /** `schedule.keep_awake_release_grace`, in ms. */
  readonly releaseGraceMs: number;
  readonly clock: Clock;
  /** The launcher of this platform, or `undefined` when there is none (Windows without the helper). */
  readonly launcher: ProcessLauncher | undefined;
  readonly situations?: SituationSink;
  readonly parentEnv?: NodeJS.ProcessEnv;
  readonly cwd?: string;
}

/**
 * Builds the manager of this platform: the adapter of the system the daemon runs on, over the
 * `ProcessLauncher`. When the system has no adapter (`unsupported_platform`) or the launcher is
 * missing (`no_launcher`), the manager is still built and every hold reports it as
 * `schedule.keep_awake_failed`, so the daemon never has to ask "is there one?".
 *
 * Point of use (P6, the scheduler; NOT wired in P4):
 * 1. at the start of the daemon, `const keepAwake = createKeepAwakeManager({ ..., mode: () => config.schedule.keep_awake })`;
 * 2. around each scheduled run, `const lease = await keepAwake.acquire(...)` before the first step
 *    and `await lease.release()` in the `finally` (so a failure and a cancel give the machine back);
 * 3. at the stop of the daemon, `await keepAwake.releaseAll()`.
 */
export function createKeepAwakeManager(options: CreateKeepAwakeManagerOptions): KeepAwakeManager {
  const base = { mode: options.mode, clock: options.clock };
  const situations = options.situations === undefined ? {} : { situations: options.situations };
  if (!isKeepAwakePlatform(options.platform)) {
    return new KeepAwakeManager({
      ...base,
      ...situations,
      adapter: undefined,
      unavailable: {
        reason: 'unsupported_platform',
        detail: `there is no way to keep ${options.platform} awake`,
      },
    });
  }
  if (options.launcher === undefined) {
    return new KeepAwakeManager({
      ...base,
      ...situations,
      adapter: undefined,
      unavailable: {
        reason: 'no_launcher',
        detail: 'this system has no process launcher to start the command that keeps it awake',
      },
    });
  }
  const adapter = createProcessKeepAwake({
    launcher: options.launcher,
    clock: options.clock,
    platform: options.platform,
    daemonPid: options.daemonPid,
    startupCheckMs: options.startupCheckMs,
    releaseGraceMs: options.releaseGraceMs,
    ...(options.parentEnv === undefined ? {} : { parentEnv: options.parentEnv }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  });
  return new KeepAwakeManager({ ...base, ...situations, adapter });
}
