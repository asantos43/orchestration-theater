// SPDX-License-Identifier: MPL-2.0
import { AdapterUnavailable, Conflict, NotFound, PermissionDenied } from '@otheater/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeWithLauncher } from '../launcher-fixture.js';
import {
  terminalRig,
  type TerminalRig,
  type TerminalRigOptions,
} from './terminal-fixture.test-support.js';

/**
 * The policy of the terminal service (plan of Phase 12, P13a): what `app.terminal` allows, who
 * owns a session, and the events (`terminal.*`). A real `pipe` adapter runs `process.execPath` with a
 * small program; no shell and no network is involved.
 */

const rigs: TerminalRig[] = [];

afterEach(async () => {
  await Promise.all(rigs.splice(0).map((rig) => rig.dispose()));
});

async function rigOf(options?: TerminalRigOptions): Promise<TerminalRig> {
  const rig = await terminalRig(options);
  rigs.push(rig);
  return rig;
}

const node = (code: string): string[] => [process.execPath, '-e', code];
const ECHO = "process.stdin.on('data', (d) => process.stdout.write('echo:' + d));";
const FOREVER = 'setInterval(() => undefined, 1000);';

describe('TerminalService: refusals (no launcher needed)', () => {
  it('app.terminal: off refuses and says terminal.denied with app_terminal_off', async () => {
    const rig = await rigOf({ mode: 'off' });
    expect(rig.service.available()).toBe(false);
    await expect(
      rig.service.open({ scenarioId: 's1', origin: 'producer', label: 'shell' }),
    ).rejects.toBeInstanceOf(PermissionDenied);
    expect(rig.situations.of('terminal.denied')).toEqual([
      { scenarioId: 's1', origin: 'producer', reason: 'app_terminal_off' },
    ]);
    expect(rig.situations.of('terminal.opened')).toEqual([]);
  });

  it('a platform with no launcher refuses with no_launcher', async () => {
    const rig = await rigOf({ launcher: null });
    expect(rig.service.available()).toBe(false);
    await expect(
      rig.service.open({ scenarioId: 's1', origin: 'producer', label: 'shell' }),
    ).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(rig.situations.of('terminal.denied')).toMatchObject([{ reason: 'no_launcher' }]);
    expect(rig.service.list('s1')).toEqual([]);
  });

  it('an unknown scenario is a NotFound with not_found', async () => {
    const rig = await rigOf();
    await expect(
      rig.service.open({ scenarioId: 'nope', origin: 'producer', label: 'shell' }),
    ).rejects.toBeInstanceOf(NotFound);
    expect(rig.situations.of('terminal.denied')).toMatchObject([
      { scenarioId: 'nope', reason: 'not_found' },
    ]);
  });

  it('app.terminal: sandbox with no sandbox refuses and never runs unconfined', async () => {
    const rig = await rigOf({ mode: 'sandbox', confine: null });
    await expect(
      rig.service.open({ scenarioId: 's1', origin: 'producer', label: 'shell' }),
    ).rejects.toBeInstanceOf(AdapterUnavailable);
    expect(rig.situations.of('terminal.denied')).toMatchObject([{ reason: 'no_sandbox' }]);
    expect(rig.adapter?.list()).toEqual([]);
  });

  it('a sandbox that fails to wrap the command refuses too, with the cause kept', async () => {
    const rig = await rigOf({
      confine: () => Promise.reject(new Error('no bwrap')),
    });
    const failure = await rig.service
      .open({ scenarioId: 's1', origin: 'producer', label: 'shell' })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(AdapterUnavailable);
    expect((failure as Error).cause).toBeInstanceOf(Error);
    expect(rig.situations.of('terminal.denied')).toMatchObject([{ reason: 'no_sandbox' }]);
    expect(rig.adapter?.list()).toEqual([]);
  });

  it('a session of another scenario or an unknown id is a NotFound with not_found', async () => {
    const rig = await rigOf();
    expect(() => rig.service.get('s1', 'T9')).toThrow(NotFound);
    expect(() => rig.service.read('s1', 'T9')).toThrow(NotFound);
    await expect(rig.service.write('s1', 'T9', 'x')).rejects.toBeInstanceOf(NotFound);
    expect(rig.situations.of('terminal.denied')).toHaveLength(3);
    expect(rig.situations.of('terminal.denied')[0]).toMatchObject({
      reason: 'not_found',
      terminalId: 'T9',
    });
  });
});

describeWithLauncher('TerminalService: sessions', { timeout: 60_000 }, () => {
  it('opens a session in the sandbox, tells terminal.opened without content and lists it', async () => {
    const rig = await rigOf();
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node(ECHO),
      size: { cols: 100, rows: 30 },
    });
    expect(info).toMatchObject({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      state: 'running',
      pty: false,
      place: 'sandbox',
      cols: 100,
      rows: 30,
    });
    expect(rig.situations.of('terminal.opened')).toEqual([
      {
        scenarioId: 's1',
        terminalId: info.id,
        origin: 'producer',
        place: 'sandbox',
        adapter: 'pipe',
        pty: false,
        cols: 100,
        rows: 30,
      },
    ]);
    expect(rig.service.available()).toBe(true);
    expect(rig.service.list('s1').map((entry) => entry.id)).toEqual([info.id]);
    expect(rig.service.list('other')).toEqual([]);
    expect(rig.service.runningIn('s1')).toBe(1);
  });

  it('runs in the worktree of the scenario, and mode host says place: host', async () => {
    const rig = await rigOf({ mode: 'host', confine: null });
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node('process.stdout.write(process.cwd());'),
    });
    expect(info.place).toBe('host');
    await vi.waitFor(
      () => {
        expect(rig.service.get('s1', info.id).state).toBe('exited');
      },
      {
        timeout: 20_000,
      },
    );
    expect(rig.service.read('s1', info.id).text).toBe(rig.worktree);
  });

  it('the confinement wraps the command of a sandbox session', async () => {
    const seen: string[] = [];
    const rig = await rigOf({
      confine: (launch, worktree) => {
        seen.push(launch.cmd, worktree);
        return Promise.resolve(launch);
      },
    });
    await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node('process.exit(0);'),
    });
    expect(seen).toEqual([process.execPath, rig.worktree]);
  });

  it('refuses the session over terminal.session.max_sessions with too_many', async () => {
    const rig = await rigOf({ session: { max_sessions: 1 } });
    await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'a',
      argv: node(FOREVER),
    });
    await expect(
      rig.service.open({ scenarioId: 's1', origin: 'producer', label: 'b', argv: node(FOREVER) }),
    ).rejects.toBeInstanceOf(Conflict);
    expect(rig.situations.of('terminal.denied')).toMatchObject([{ reason: 'too_many' }]);
    expect(rig.situations.of('terminal.opened')).toHaveLength(1);
  });

  it('terminal.closed comes after terminal.opened, with the exit and sizes, never the text', async () => {
    const rig = await rigOf();
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'actor',
      label: 'coder',
      role: 'coder',
      argv: node("process.stdout.write('secret-output'); process.exit(2);"),
    });
    await vi.waitFor(
      () => {
        expect(rig.situations.of('terminal.closed')).toHaveLength(1);
      },
      {
        timeout: 20_000,
      },
    );
    const types = rig.situations.recorded.map((entry) => entry.type);
    expect(types.indexOf('terminal.opened')).toBeLessThan(types.indexOf('terminal.closed'));
    expect(rig.situations.of('terminal.closed')[0]).toMatchObject({
      scenarioId: 's1',
      terminalId: info.id,
      origin: 'actor',
      reason: 'exited',
      exitCode: 2,
      outputBytes: Buffer.byteLength('secret-output'),
      droppedBytes: 0,
    });
    expect(rig.situations.of('terminal.opened')[0]).toMatchObject({ role: 'coder' });
    expect(JSON.stringify(rig.situations.recorded)).not.toContain('secret-output');
  });

  it('writes to the stdin of a session; a write to an ended one is exited, never a crash', async () => {
    const rig = await rigOf();
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node(ECHO),
    });
    await rig.service.write('s1', info.id, 'hi\n');
    await vi.waitFor(
      () => {
        expect(rig.service.read('s1', info.id).text).toContain('echo:hi');
      },
      {
        timeout: 20_000,
      },
    );
    await rig.service.close('s1', info.id);
    await expect(rig.service.write('s1', info.id, 'LATE-KEYS')).rejects.toBeInstanceOf(Conflict);
    expect(rig.situations.of('terminal.denied')).toMatchObject([
      { reason: 'exited', terminalId: info.id },
    ]);
    // The text typed is in no event.
    expect(JSON.stringify(rig.situations.recorded)).not.toContain('echo:hi');
    expect(JSON.stringify(rig.situations.recorded)).not.toContain('LATE-KEYS');
  });

  it('close ends the session with the reason closed', async () => {
    const rig = await rigOf();
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node(FOREVER),
    });
    const closed = await rig.service.close('s1', info.id);
    expect(closed.state).toBe('exited');
    await vi.waitFor(
      () => {
        expect(rig.situations.of('terminal.closed')).toHaveLength(1);
      },
      {
        timeout: 20_000,
      },
    );
    expect(rig.situations.of('terminal.closed')[0]).toMatchObject({ reason: 'closed' });
  });

  it('resize is not applied by the pipe adapter and terminal.degraded says so only once', async () => {
    const rig = await rigOf();
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node(FOREVER),
    });
    expect(await rig.service.resize('s1', info.id, { cols: 90, rows: 20 })).toEqual({
      cols: 90,
      rows: 20,
      applied: false,
    });
    await rig.service.resize('s1', info.id, { cols: 91, rows: 21 });
    expect(rig.situations.of('terminal.degraded')).toEqual([
      { scenarioId: 's1', terminalId: info.id, reason: 'resize_ignored' },
    ]);
  });

  it('says terminal.degraded buffer_cut when the output outgrows terminal.session.buffer_size', async () => {
    const rig = await rigOf({ session: { buffer_size: 64 } });
    await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node("process.stdout.write('x'.repeat(500));"),
    });
    await vi.waitFor(
      () => {
        expect(rig.situations.of('terminal.degraded')).toHaveLength(1);
      },
      {
        timeout: 20_000,
      },
    );
    expect(rig.situations.of('terminal.degraded')[0]).toMatchObject({ reason: 'buffer_cut' });
  });

  it('timeoutMs ends the session with the reason timeout', async () => {
    const rig = await rigOf();
    await rig.service.open({
      scenarioId: 's1',
      origin: 'actor',
      label: 'coder',
      argv: node(FOREVER),
      timeoutMs: 300,
    });
    await vi.waitFor(
      () => {
        expect(rig.situations.of('terminal.closed')).toHaveLength(1);
      },
      {
        timeout: 20_000,
      },
    );
    expect(rig.situations.of('terminal.closed')[0]).toMatchObject({ reason: 'timeout' });
  });

  it('waitForExit returns at once for an ended session, on exit for a running one and at the limit otherwise', async () => {
    const rig = await rigOf();
    const quick = await rig.service.open({
      scenarioId: 's1',
      origin: 'actor',
      label: 'coder',
      argv: node('process.exit(0);'),
    });
    expect((await rig.service.waitForExit('s1', quick.id, 20_000)).state).toBe('exited');
    const slow = await rig.service.open({
      scenarioId: 's1',
      origin: 'actor',
      label: 'coder',
      argv: node(FOREVER),
    });
    expect((await rig.service.waitForExit('s1', slow.id, 100)).state).toBe('running');
    const abort = new AbortController();
    setTimeout(() => {
      abort.abort();
    }, 50);
    expect((await rig.service.waitForExit('s1', slow.id, 20_000, abort.signal)).state).toBe(
      'running',
    );
  });

  it('subscribe hears one session; recordSlowClient and deny only report', async () => {
    const rig = await rigOf();
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node(ECHO),
    });
    const heard: string[] = [];
    const stop = rig.service.subscribe('s1', info.id, (event) => {
      if (event.kind === 'output') heard.push(event.data);
    });
    await rig.service.write('s1', info.id, 'z\n');
    await vi.waitFor(
      () => {
        expect(heard.join('')).toContain('echo:z');
      },
      { timeout: 20_000 },
    );
    stop();
    expect(() => rig.service.subscribe('other', info.id, () => undefined)).toThrow(NotFound);
    rig.service.recordSlowClient('s1');
    rig.service.deny('s1', 'actor', 'tools_off', { tool: 'terminal_run' });
    expect(rig.situations.of('terminal.degraded').at(-1)).toEqual({
      scenarioId: 's1',
      reason: 'slow_client',
    });
    expect(rig.situations.of('terminal.denied').at(-1)).toEqual({
      scenarioId: 's1',
      origin: 'actor',
      reason: 'tools_off',
      tool: 'terminal_run',
    });
  });

  it('closeAll ends everything with daemon_stop and then refuses new sessions', async () => {
    const rig = await rigOf();
    const info = await rig.service.open({
      scenarioId: 's1',
      origin: 'producer',
      label: 'shell',
      argv: node(FOREVER),
    });
    await rig.service.closeAll();
    expect(rig.service.get('s1', info.id).state).toBe('exited');
    await vi.waitFor(
      () => {
        expect(rig.situations.of('terminal.closed')).toHaveLength(1);
      },
      {
        timeout: 20_000,
      },
    );
    expect(rig.situations.of('terminal.closed')[0]).toMatchObject({ reason: 'daemon_stop' });
    await expect(
      rig.service.open({
        scenarioId: 's1',
        origin: 'producer',
        label: 'shell',
        argv: node(FOREVER),
      }),
    ).rejects.toBeInstanceOf(AdapterUnavailable);
  });
});
