// SPDX-License-Identifier: MPL-2.0
import {
  KEEP_AWAKE_PORT_VERSION,
  KeepAwakeUnavailable,
  type AcquireOptions,
  type KeepAwake,
  type KeepAwakeHandle,
} from '@otheater/core';
import { FakeClock, FakeProcessLauncher } from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { SituationSink } from '../situations.js';
import { createKeepAwakeManager } from './index.js';
import { KeepAwakeManager } from './manager.js';
import type { KeepAwakeMode } from './settings.js';

interface Recorded {
  readonly type: string;
  readonly payload: unknown;
}

function recorder(): { sink: SituationSink; events: Recorded[]; types: () => string[] } {
  const events: Recorded[] = [];
  const sink: SituationSink = {
    record(type, payload) {
      events.push({ type, payload });
    },
  };
  return { sink, events, types: () => events.map((event) => event.type) };
}

/** An adapter that holds nothing: it counts what the manager asks of it. */
class CountingKeepAwake implements KeepAwake {
  readonly id = 'counting';
  readonly implements = { port: 'KeepAwake', range: `^${KEEP_AWAKE_PORT_VERSION}` } as const;
  readonly reasons: string[] = [];
  releases = 0;
  failWith: Error | undefined;
  /** When set, `acquire` waits for it (to test two callers that arrive while the first one starts). */
  gate: Promise<void> | undefined;
  readonly lost: ((detail: string) => void)[] = [];

  async acquire(reason: string, options: AcquireOptions = {}): Promise<KeepAwakeHandle> {
    this.reasons.push(reason);
    if (this.gate !== undefined) await this.gate;
    if (this.failWith !== undefined) throw this.failWith;
    if (options.onLost !== undefined) this.lost.push(options.onLost);
    let released = false;
    return {
      release: () => {
        if (!released) {
          released = true;
          this.releases += 1;
        }
        return Promise.resolve();
      },
    };
  }
}

function setup(mode: () => KeepAwakeMode = () => 'while_running') {
  const adapter = new CountingKeepAwake();
  const clock = new FakeClock();
  const log = recorder();
  const manager = new KeepAwakeManager({ adapter, mode, clock, situations: log.sink });
  return { adapter, clock, manager, ...log };
}

describe('KeepAwakeManager: counting', () => {
  it('holds once and gives back at the end', async () => {
    const { adapter, manager, types } = setup();

    const lease = await manager.acquire('workflow a');
    expect(adapter.reasons).toEqual(['workflow a']);
    expect(manager.holders).toBe(1);
    expect(manager.holding).toBe(true);
    expect(adapter.releases).toBe(0);

    await lease.release();

    expect(adapter.releases).toBe(1);
    expect(manager.holders).toBe(0);
    expect(manager.holding).toBe(false);
    expect(types()).toEqual(['schedule.keep_awake_started', 'schedule.keep_awake_released']);
  });

  it('two workflows at once share ONE hold, and it is given back when the last ends', async () => {
    const { adapter, manager, types } = setup();

    const first = await manager.acquire('workflow a');
    const second = await manager.acquire('workflow b');

    expect(adapter.reasons).toEqual(['workflow a']);
    expect(manager.holders).toBe(2);

    await first.release();
    expect(adapter.releases).toBe(0);
    expect(manager.holding).toBe(true);

    await second.release();
    expect(adapter.releases).toBe(1);
    expect(manager.holding).toBe(false);
    expect(types()).toEqual(['schedule.keep_awake_started', 'schedule.keep_awake_released']);
  });

  it('a lease released twice counts once (the other one still holds)', async () => {
    const { adapter, manager } = setup();
    const first = await manager.acquire('a');
    const second = await manager.acquire('b');

    await first.release();
    await first.release();

    expect(manager.holders).toBe(1);
    expect(adapter.releases).toBe(0);
    await second.release();
    expect(adapter.releases).toBe(1);
  });

  it('two callers that arrive while the first one is starting wait for the same start', async () => {
    const { adapter, manager } = setup();
    let open: () => void = () => undefined;
    adapter.gate = new Promise<void>((resolve) => {
      open = resolve;
    });

    const first = manager.acquire('a');
    const second = manager.acquire('b');
    open();
    const leases = await Promise.all([first, second]);

    expect(adapter.reasons).toHaveLength(1);
    expect(manager.holders).toBe(2);
    for (const lease of leases) await lease.release();
    expect(adapter.releases).toBe(1);
  });

  it('starts a new hold after the last one ended, with the new reason', async () => {
    const { adapter, manager, types } = setup();

    await (await manager.acquire('first')).release();
    const again = await manager.acquire('second');

    expect(adapter.reasons).toEqual(['first', 'second']);
    await again.release();
    expect(types().filter((type) => type === 'schedule.keep_awake_started')).toHaveLength(2);
  });

  it('reports how long the hold lasted', async () => {
    const { clock, manager, events } = setup();
    const lease = await manager.acquire('a');

    await clock.advance(90_000);
    await lease.release();

    expect(events.at(-1)).toEqual({
      type: 'schedule.keep_awake_released',
      payload: { adapter: 'counting', why: 'a', heldMs: 90_000, lost: false },
    });
  });

  it('cleans the reason before it reaches the adapter and the events', async () => {
    const { adapter, manager, events } = setup();

    await (await manager.acquire('  line one\nline two ')).release();

    expect(adapter.reasons).toEqual(['line one line two']);
    expect(events[0]).toEqual({
      type: 'schedule.keep_awake_started',
      payload: { adapter: 'counting', why: 'line one line two' },
    });
  });
});

describe('KeepAwakeManager: the key schedule.keep_awake', () => {
  it('off: nothing is asked of the system and no event is written', async () => {
    const { adapter, manager, events } = setup(() => 'off');

    const lease = await manager.acquire('workflow a');
    await lease.release();
    await lease.release();

    expect(adapter.reasons).toEqual([]);
    expect(events).toEqual([]);
    expect(manager.holders).toBe(0);
  });

  it('is read at each hold: a change applies to the next one and the one in progress ends as taken', async () => {
    let mode: KeepAwakeMode = 'while_running';
    const { adapter, manager } = setup(() => mode);

    const running = await manager.acquire('a');
    mode = 'off';
    const skipped = await manager.acquire('b');
    await skipped.release();
    expect(manager.holders).toBe(1);

    await running.release();
    expect(adapter.releases).toBe(1);

    const after = await manager.acquire('c');
    expect(adapter.reasons).toEqual(['a']);
    await after.release();

    mode = 'while_running';
    await (await manager.acquire('d')).release();
    expect(adapter.reasons).toEqual(['a', 'd']);
  });
});

describe('KeepAwakeManager: failures never reach the workflow', () => {
  it('a missing command gives schedule.keep_awake_failed and a lease that is safe to release', async () => {
    const { adapter, manager, events } = setup();
    adapter.failWith = new KeepAwakeUnavailable(
      'command_missing',
      'systemd-inhibit is not installed',
    );

    const lease = await manager.acquire('workflow a');
    await expect(lease.release()).resolves.toBeUndefined();

    expect(events).toEqual([
      {
        type: 'schedule.keep_awake_failed',
        payload: {
          adapter: 'counting',
          why: 'workflow a',
          reason: 'command_missing',
          detail: 'systemd-inhibit is not installed',
        },
      },
    ]);
    expect(manager.holding).toBe(false);
    expect(adapter.releases).toBe(0);
  });

  it('a child that dies early (exited_early) is reported with its reason', async () => {
    const { adapter, manager, events } = setup();
    adapter.failWith = new KeepAwakeUnavailable('exited_early', 'caffeinate ended at once');

    await (await manager.acquire('x')).release();

    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ reason: 'exited_early' });
  });

  it('an error that is not typed becomes start_failed', async () => {
    const { adapter, manager, events } = setup();
    adapter.failWith = new Error('boom');

    await (await manager.acquire('x')).release();

    expect(events[0]?.payload).toMatchObject({ reason: 'start_failed', detail: 'boom' });
  });

  it('the next hold tries again after a failure', async () => {
    const { adapter, manager, types } = setup();
    adapter.failWith = new KeepAwakeUnavailable('command_missing', 'gone');
    await (await manager.acquire('a')).release();

    adapter.failWith = undefined;
    const lease = await manager.acquire('b');

    expect(adapter.reasons).toEqual(['a', 'b']);
    expect(manager.holding).toBe(true);
    await lease.release();
    expect(types()).toEqual([
      'schedule.keep_awake_failed',
      'schedule.keep_awake_started',
      'schedule.keep_awake_released',
    ]);
  });

  it('a long detail is cut to what the event accepts and is never empty', async () => {
    const { adapter, manager, events } = setup();
    adapter.failWith = new KeepAwakeUnavailable('start_failed', 'x'.repeat(2000));
    await (await manager.acquire('a')).release();
    adapter.failWith = new KeepAwakeUnavailable('start_failed', ' \n ');
    await (await manager.acquire('b')).release();

    const [long, empty] = events.map((event) => (event.payload as { detail: string }).detail);
    expect(long).toHaveLength(512);
    expect(empty).toBe('no detail');
  });

  it('works with no sink at all', async () => {
    const adapter = new CountingKeepAwake();
    adapter.failWith = new Error('boom');
    const manager = new KeepAwakeManager({
      adapter,
      mode: () => 'while_running',
      clock: new FakeClock(),
    });

    await expect((await manager.acquire('x')).release()).resolves.toBeUndefined();
  });
});

describe('KeepAwakeManager: a hold that is lost', () => {
  it('writes keep_awake_failed (lost) once, does not start again, and the release says lost', async () => {
    const { adapter, manager, events } = setup();
    const lease = await manager.acquire('workflow a');

    adapter.lost[0]?.('caffeinate ended by itself (exit code 1)');
    adapter.lost[0]?.('again');

    expect(manager.holding).toBe(false);
    expect(adapter.reasons).toHaveLength(1);
    await lease.release();

    expect(events.map((event) => event.type)).toEqual([
      'schedule.keep_awake_started',
      'schedule.keep_awake_failed',
      'schedule.keep_awake_released',
    ]);
    expect(events[1]?.payload).toMatchObject({
      reason: 'lost',
      detail: 'caffeinate ended by itself (exit code 1)',
    });
    expect(events[2]?.payload).toMatchObject({ lost: true });
  });

  it('a second workflow that arrives while the hold is lost shares it (no loop of attempts)', async () => {
    const { adapter, manager } = setup();
    const first = await manager.acquire('a');
    adapter.lost[0]?.('gone');

    const second = await manager.acquire('b');

    expect(adapter.reasons).toEqual(['a']);
    await first.release();
    await second.release();
  });

  it('a loss reported after the release is ignored', async () => {
    const { adapter, manager, types } = setup();
    await (await manager.acquire('a')).release();

    adapter.lost[0]?.('late');

    expect(types()).toEqual(['schedule.keep_awake_started', 'schedule.keep_awake_released']);
  });
});

describe('KeepAwakeManager.releaseAll', () => {
  it('gives the hold back whatever the leases still say, and a later release does not repeat it', async () => {
    const { adapter, manager, types } = setup();
    const first = await manager.acquire('a');
    const second = await manager.acquire('b');

    await manager.releaseAll();

    expect(adapter.releases).toBe(1);
    expect(manager.holders).toBe(0);
    await first.release();
    await second.release();
    expect(adapter.releases).toBe(1);
    expect(types()).toEqual(['schedule.keep_awake_started', 'schedule.keep_awake_released']);
  });

  it('is safe with nothing held and when called twice', async () => {
    const { manager } = setup();
    await expect(manager.releaseAll()).resolves.toBeUndefined();
    await manager.acquire('a');
    await manager.releaseAll();
    await expect(manager.releaseAll()).resolves.toBeUndefined();
  });

  it('waits for a hold that is still starting', async () => {
    const { adapter, manager } = setup();
    let open: () => void = () => undefined;
    adapter.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const pending = manager.acquire('a');
    await vi.waitFor(() => {
      expect(adapter.reasons).toHaveLength(1);
    });

    const all = manager.releaseAll();
    open();
    await all;
    await pending;

    expect(adapter.releases).toBe(1);
  });
});

describe('KeepAwakeManager without an adapter', () => {
  it('reports why, at each hold, and never rejects', async () => {
    const log = recorder();
    const manager = new KeepAwakeManager({
      adapter: undefined,
      unavailable: { reason: 'no_launcher', detail: 'no launcher here' },
      mode: () => 'while_running',
      clock: new FakeClock(),
      situations: log.sink,
    });

    await (await manager.acquire('a')).release();
    await (await manager.acquire('b')).release();

    expect(log.events).toHaveLength(2);
    expect(log.events[0]).toEqual({
      type: 'schedule.keep_awake_failed',
      payload: { adapter: null, why: 'a', reason: 'no_launcher', detail: 'no launcher here' },
    });
  });
});

describe('createKeepAwakeManager', () => {
  function build(platform: string, launcher: FakeProcessLauncher | undefined) {
    const clock = new FakeClock();
    const log = recorder();
    const manager = createKeepAwakeManager({
      platform,
      daemonPid: 99,
      mode: () => 'while_running',
      startupCheckMs: 500,
      releaseGraceMs: 5000,
      clock,
      launcher,
      situations: log.sink,
      parentEnv: { PATH: '/usr/bin' },
    });
    return { clock, manager, ...log };
  }

  it('on a system with no adapter it reports unsupported_platform and launches nothing', async () => {
    const launcher = new FakeProcessLauncher();
    const { manager, events } = build('freebsd', launcher);

    await (await manager.acquire('a')).release();

    expect(events[0]?.payload).toMatchObject({ adapter: null, reason: 'unsupported_platform' });
    expect(launcher.launched).toHaveLength(0);
  });

  it('with no launcher it reports no_launcher', async () => {
    const { manager, events } = build('win32', undefined);

    await (await manager.acquire('a')).release();

    expect(events[0]?.payload).toMatchObject({ adapter: null, reason: 'no_launcher' });
  });

  it('end to end on Linux with a fake launcher: one child for two workflows, killed at the last release', async () => {
    const launcher = new FakeProcessLauncher();
    const { clock, manager, types } = build('linux', launcher);

    const first = manager.acquire('workflow a');
    await vi.waitFor(() => {
      expect(clock.pendingSleeps).toBeGreaterThan(0);
    });
    await clock.advance(500);
    const leaseA = await first;
    const leaseB = await manager.acquire('workflow b');

    expect(launcher.launched).toHaveLength(1);
    expect(launcher.launched[0]?.options.cmd).toBe('systemd-inhibit');
    await leaseA.release();
    expect(launcher.running).toHaveLength(1);
    await leaseB.release();
    expect(launcher.running).toHaveLength(0);
    expect(types()).toEqual(['schedule.keep_awake_started', 'schedule.keep_awake_released']);
  });

  it('end to end: a command that is not installed gives an event and the run goes on', async () => {
    const launcher = new FakeProcessLauncher();
    launcher.failWith = new Error('spawn caffeinate ENOENT');
    const { manager, events } = build('darwin', launcher);

    const lease = await manager.acquire('workflow a');
    await lease.release();

    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      adapter: 'caffeinate',
      reason: 'command_missing',
    });
  });
});
