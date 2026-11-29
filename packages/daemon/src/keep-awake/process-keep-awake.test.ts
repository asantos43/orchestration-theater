// SPDX-License-Identifier: MPL-2.0
import { isAbsolute } from 'node:path';
import {
  KeepAwakeUnavailable,
  type KeepAwakeHandle,
  type LaunchedProcess,
  type LaunchOptions,
} from '@otheater/core';
import { FakeClock, FakeProcessLauncher, type FakeLaunchedProcess } from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { pickEnv, ProcessKeepAwake, type ProcessKeepAwakeOptions } from './process-keep-awake.js';

function firstChild(launcher: FakeProcessLauncher): FakeLaunchedProcess {
  const child = launcher.launched[0];
  if (child === undefined) throw new Error('nothing was launched');
  return child;
}

const PARENT_ENV = {
  PATH: '/usr/bin',
  HOME: '/home/someone',
  SECRET_TOKEN: 'must-not-reach-the-child',
  ANTHROPIC_API_KEY: 'must-not-reach-the-child',
};

function setup(platform: string, overrides: Partial<ProcessKeepAwakeOptions> = {}) {
  const launcher = new FakeProcessLauncher();
  const clock = new FakeClock();
  const adapter = new ProcessKeepAwake({
    launcher,
    clock,
    platform,
    daemonPid: 4321,
    startupCheckMs: 500,
    releaseGraceMs: 5000,
    parentEnv: PARENT_ENV,
    ...overrides,
  });
  return { launcher, clock, adapter };
}

/** Starts `acquire` and lets the startup check pass (time moves past it), like a child that stays up. */
async function acquireAndSettle(
  adapter: ProcessKeepAwake,
  clock: FakeClock,
  reason = 'workflow daily-report',
  onLost?: (detail: string) => void,
): Promise<KeepAwakeHandle> {
  const pending = adapter.acquire(reason, onLost === undefined ? {} : { onLost });
  await vi.waitFor(() => {
    expect(clock.pendingSleeps).toBeGreaterThan(0);
  });
  await clock.advance(500);
  return pending;
}

describe('ProcessKeepAwake: the command on each system', () => {
  it('Linux: systemd-inhibit with an argument array, an absolute cwd and a cut environment', async () => {
    const { launcher, clock, adapter } = setup('linux');
    await acquireAndSettle(adapter, clock, 'workflow daily-report');

    expect(launcher.launched).toHaveLength(1);
    const { options } = firstChild(launcher);
    expect(options.cmd).toBe('systemd-inhibit');
    expect(options.args).toEqual([
      '--what=sleep:idle',
      '--who=OTheater',
      '--why=workflow daily-report',
      '--mode=block',
      'tail',
      '--pid=4321',
      '-f',
      '/dev/null',
    ]);
    expect(isAbsolute(options.cwd)).toBe(true);
    expect(options.env).toEqual({ PATH: '/usr/bin', HOME: '/home/someone' });
    expect(adapter.id).toBe('systemd-inhibit');
    expect(adapter.implements.port).toBe('KeepAwake');
  });

  it('macOS: caffeinate -i -w <daemon pid>', async () => {
    const { launcher, clock, adapter } = setup('darwin');
    await acquireAndSettle(adapter, clock);

    const { options } = firstChild(launcher);
    expect(options.cmd).toBe('caffeinate');
    expect(options.args).toEqual(['-i', '-w', '4321']);
    expect(options.env).not.toHaveProperty('SECRET_TOKEN');
    expect(adapter.id).toBe('caffeinate');
  });

  it('Windows: PowerShell with the encoded script, waiting for the daemon pid', async () => {
    const { launcher, clock, adapter } = setup('win32', {
      parentEnv: { Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', SECRET_TOKEN: 'x' },
    });
    await acquireAndSettle(adapter, clock);

    const { options } = firstChild(launcher);
    expect(options.cmd).toBe('powershell.exe');
    expect(options.args.slice(0, 4)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
    ]);
    const script = Buffer.from(options.args[4] ?? '', 'base64').toString('utf16le');
    expect(script).toContain('SetThreadExecutionState');
    expect(script).toContain('Wait-Process -Id 4321');
    // The names match without regard to case on Windows, and the secret stays out.
    expect(options.env).toEqual({ Path: 'C:\\Windows', SystemRoot: 'C:\\Windows' });
    expect(adapter.id).toBe('powershell');
  });

  it('cleans the reason before it becomes an argument', async () => {
    const { launcher, clock, adapter } = setup('linux');
    await acquireAndSettle(adapter, clock, 'a\nb\u0000c');
    expect(launcher.launched[0]?.options.args[2]).toBe('--why=a b c');
  });

  it('refuses a system with no adapter with unsupported_platform, launching nothing', async () => {
    const { launcher, adapter } = setup('freebsd');
    await expect(adapter.acquire('x')).rejects.toMatchObject({ reason: 'unsupported_platform' });
    expect(launcher.launched).toHaveLength(0);
    expect(adapter.id).toBe('none');
  });

  it('turns a daemon pid that cannot be written into the command into start_failed', async () => {
    const { launcher, adapter } = setup('darwin', { daemonPid: 0 });
    const error = await adapter.acquire('x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KeepAwakeUnavailable);
    expect((error as KeepAwakeUnavailable).reason).toBe('start_failed');
    expect(launcher.launched).toHaveLength(0);
  });
});

describe.each(['linux', 'darwin', 'win32'])(
  'ProcessKeepAwake on %s: the life of a hold',
  (platform) => {
    it('release ends the child tree', async () => {
      const { launcher, clock, adapter } = setup(platform);
      const hold = await acquireAndSettle(adapter, clock);
      const child = firstChild(launcher);
      expect(child.alive).toBe(true);

      await hold.release();

      expect(child.killTreeCalls).toBe(1);
      expect(child.alive).toBe(false);
    });

    it('a second release is safe: the child is killed once and nothing throws', async () => {
      const { launcher, clock, adapter } = setup(platform);
      const hold = await acquireAndSettle(adapter, clock);

      await hold.release();
      await hold.release();
      await Promise.all([hold.release(), hold.release()]);

      expect(launcher.launched[0]?.killTreeCalls).toBe(1);
    });

    it('a missing command (ENOENT) rejects with command_missing, not with a crash', async () => {
      const { launcher, adapter } = setup(platform);
      launcher.failWith = new Error('spawn x ENOENT');

      const error = await adapter.acquire('x').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(KeepAwakeUnavailable);
      expect((error as KeepAwakeUnavailable).reason).toBe('command_missing');
      expect(launcher.launched).toHaveLength(0);
    });

    it('a launch that fails for another reason rejects with start_failed', async () => {
      const { launcher, adapter } = setup(platform);
      launcher.failWith = new Error('permission denied');

      await expect(adapter.acquire('x')).rejects.toMatchObject({ reason: 'start_failed' });
    });

    it('a child that dies at once rejects with exited_early and leaves nothing running', async () => {
      const { launcher, adapter } = setup(platform);
      const pending = adapter.acquire('x');
      await vi.waitFor(() => {
        expect(launcher.launched).toHaveLength(1);
      });
      firstChild(launcher).exit(1);

      const error = await pending.catch((e: unknown) => e);

      expect(error).toBeInstanceOf(KeepAwakeUnavailable);
      expect((error as KeepAwakeUnavailable).reason).toBe('exited_early');
      expect((error as KeepAwakeUnavailable).message).toContain('exit code 1');
      expect(launcher.running).toHaveLength(0);
    });

    it('a child that ends later, with no release, is told to onLost once', async () => {
      const { launcher, clock, adapter } = setup(platform);
      const onLost = vi.fn();
      const hold = await acquireAndSettle(adapter, clock, 'x', onLost);

      firstChild(launcher).exit(null, 'SIGKILL');
      await vi.waitFor(() => {
        expect(onLost).toHaveBeenCalledTimes(1);
      });

      expect(String(onLost.mock.calls[0]?.[0])).toContain('signal SIGKILL');
      await expect(hold.release()).resolves.toBeUndefined();
      expect(onLost).toHaveBeenCalledTimes(1);
    });

    it('a hold that is released is never reported as lost', async () => {
      const { clock, adapter } = setup(platform);
      const onLost = vi.fn();
      const hold = await acquireAndSettle(adapter, clock, 'x', onLost);

      await hold.release();
      await Promise.resolve();

      expect(onLost).not.toHaveBeenCalled();
    });

    it('an onLost that throws does not break the adapter', async () => {
      const { launcher, clock, adapter } = setup(platform);
      const hold = await acquireAndSettle(adapter, clock, 'x', () => {
        throw new Error('boom');
      });

      firstChild(launcher).exit(1);
      await Promise.resolve();

      await expect(hold.release()).resolves.toBeUndefined();
    });
  },
);

describe('ProcessKeepAwake: the startup check', () => {
  it('with 0 it does not wait: the hold is back at once and a later death is "lost"', async () => {
    const { launcher, clock, adapter } = setup('linux', { startupCheckMs: 0 });
    const onLost = vi.fn();

    const hold = await adapter.acquire('x', { onLost });
    expect(clock.pendingSleeps).toBe(0);

    firstChild(launcher).exit(2);
    await vi.waitFor(() => {
      expect(onLost).toHaveBeenCalledTimes(1);
    });
    await hold.release();
  });

  it('releases the timer of the check when the child ends first', async () => {
    const { launcher, clock, adapter } = setup('linux');
    const pending = adapter.acquire('x');
    await vi.waitFor(() => {
      expect(launcher.launched).toHaveLength(1);
    });
    firstChild(launcher).exit(1);
    await pending.catch(() => undefined);

    expect(clock.pendingSleeps).toBe(0);
  });
});

/** A launcher whose children say `text` on stderr, as `systemd-inhibit` does when it cannot run `tail`. */
class TalkingLauncher extends FakeProcessLauncher {
  constructor(private readonly text: string) {
    super();
  }

  override async launch(opts: LaunchOptions): Promise<LaunchedProcess> {
    const child = await super.launch(opts);
    const text = this.text;
    const stderr = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
    return {
      pid: child.pid,
      stdin: child.stdin,
      stdout: child.stdout,
      stderr,
      exited: child.exited,
      killTree: (options) => child.killTree(options),
    };
  }
}

describe('ProcessKeepAwake: a command the child runs is not there', () => {
  it('Linux: systemd-inhibit that cannot run tail ends at once and says so: command_missing', async () => {
    const launcher = new TalkingLauncher('Failed to execute tail: No such file or directory\n');
    const adapter = new ProcessKeepAwake({
      launcher,
      clock: new FakeClock(),
      platform: 'linux',
      daemonPid: 4321,
      startupCheckMs: 500,
      releaseGraceMs: 5000,
      parentEnv: PARENT_ENV,
    });
    const pending = adapter.acquire('x');
    await vi.waitFor(() => {
      expect(launcher.launched).toHaveLength(1);
    });
    firstChild(launcher).exit(1);

    const error = await pending.catch((e: unknown) => e);

    expect(error).toBeInstanceOf(KeepAwakeUnavailable);
    expect((error as KeepAwakeUnavailable).reason).toBe('command_missing');
    expect((error as KeepAwakeUnavailable).message).toContain('No such file or directory');
  });

  it('exit code 127 is command_missing too', async () => {
    const { launcher, adapter } = setup('linux');
    const pending = adapter.acquire('x');
    await vi.waitFor(() => {
      expect(launcher.launched).toHaveLength(1);
    });
    firstChild(launcher).exit(127);

    await expect(pending).rejects.toMatchObject({ reason: 'command_missing' });
  });

  it('any other early exit stays exited_early', async () => {
    const { launcher, adapter } = setup('linux');
    const pending = adapter.acquire('x');
    await vi.waitFor(() => {
      expect(launcher.launched).toHaveLength(1);
    });
    firstChild(launcher).exit(1);

    await expect(pending).rejects.toMatchObject({ reason: 'exited_early' });
  });
});

describe('pickEnv', () => {
  it('takes only the named variables, by exact name on posix', () => {
    expect(pickEnv({ PATH: 'a', path: 'b', OTHER: 'c' }, ['PATH', 'HOME'], 'linux')).toEqual({
      PATH: 'a',
    });
  });

  it('matches the names without regard to case on Windows, keeping the real name', () => {
    expect(
      pickEnv({ Path: 'a', systemroot: 'b', OTHER: 'c' }, ['PATH', 'SystemRoot'], 'win32'),
    ).toEqual({
      Path: 'a',
      systemroot: 'b',
    });
  });

  it('drops a value with a NUL', () => {
    expect(pickEnv({ PATH: 'a\0b' }, ['PATH'], 'linux')).toEqual({});
  });
});
