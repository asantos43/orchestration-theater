// SPDX-License-Identifier: MPL-2.0
// Shared by the tests only (excluded from the build of the package).
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcessLauncher } from '@otheater/core';
import { InMemoryStore } from '@otheater/core/testing';
import { defaultLauncher } from '../compose.js';
import { parseConfig } from '../config.js';
import type { CommandConfiner } from '../sandbox-wiring.js';
import type { AppTerminalMode, TerminalSessionConfig } from '../shell-config.js';
import { RecordingSituations } from '../test-helpers.js';
import { realClock } from '../tools/tools-fixture.js';
import { PipeTerminalSession } from './pipe-adapter.js';
import { TerminalService, type TerminalSettings } from './service.js';

/**
 * A terminal service over the `pipe` adapter with a real launcher, a store with one scenario (`s1`)
 * and a recorder for the events. `mode` and the session settings can change between calls, as the
 * service reads them live. Tests only.
 */
export interface TerminalRig {
  readonly root: string;
  readonly worktree: string;
  readonly store: InMemoryStore;
  readonly adapter: PipeTerminalSession | undefined;
  readonly service: TerminalService;
  readonly situations: RecordingSituations;
  /** What `settings()` returns now; change it to change the next call. */
  settings: TerminalSettings;
  dispose(): Promise<void>;
}

export interface TerminalRigOptions {
  readonly mode?: AppTerminalMode;
  /** `null` for no sandbox; absent: a confiner that returns the command as it is. */
  readonly confine?: CommandConfiner | null;
  readonly session?: Partial<TerminalSessionConfig>;
  /** `null` for a platform with no launcher. */
  readonly launcher?: ProcessLauncher | null;
}

/**
 * On a platform with no real launcher (Windows today), the refusal tests still need an adapter, so
 * that the checks that come after `no_launcher` run. This one refuses to start anything; the tests
 * that start a process use `describeWithLauncher` and are skipped there.
 */
const stubLauncher: ProcessLauncher = {
  id: 'stub',
  implements: { port: 'ProcessLauncher', range: '*' },
  capabilities: () => ({ treeKill: 'descendants', memoryLimit: false, suspendedStart: false }),
  launch: () => Promise.reject(new Error('no process launcher on this platform (test stub)')),
};

/** The defaults of the configuration, with a short wait for the tests. */
export function sessionDefaults(patch: Partial<TerminalSessionConfig> = {}): TerminalSessionConfig {
  return { ...parseConfig('').terminal.session, run_wait: 10_000, ...patch };
}

export async function terminalRig(options: TerminalRigOptions = {}): Promise<TerminalRig> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'otheater-terminal-')));
  const worktree = join(root, 'wt');
  await mkdir(worktree);
  const store = new InMemoryStore({ clock: realClock });
  await store.scenarios.create({
    id: 's1',
    kind: 'chat',
    flowId: 'chat',
    name: 's1',
    folder: worktree,
  });
  const situations = new RecordingSituations();
  const launcher =
    options.launcher === null ? undefined : (options.launcher ?? defaultLauncher() ?? stubLauncher);
  const adapter =
    launcher === undefined
      ? undefined
      : new PipeTerminalSession({
          launcher,
          clock: realClock,
          ...(options.session?.keep_exited === undefined
            ? {}
            : { keepExited: options.session.keep_exited }),
        });
  const confine: CommandConfiner | undefined =
    options.confine === null
      ? undefined
      : (options.confine ?? ((launch) => Promise.resolve(launch)));
  const rig: TerminalRig = {
    root,
    worktree,
    store,
    adapter,
    situations,
    settings: { mode: options.mode ?? 'sandbox', session: sessionDefaults(options.session) },
    service: undefined as never,
    dispose: async () => {
      await adapter?.closeAll();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
    },
  };
  const service = new TerminalService({
    store,
    clock: realClock,
    adapter,
    confine,
    env: () => ({
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      ...(process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot }),
    }),
    settings: () => rig.settings,
    situations,
    logger: { warn: () => undefined, error: () => undefined } as never,
  });
  return Object.assign(rig, { service });
}
