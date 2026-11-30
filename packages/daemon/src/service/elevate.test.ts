// SPDX-License-Identifier: MPL-2.0
import type { DaemonEventPayloads, DaemonEventType } from '@otheater/protocol';
import { validateEventPayload } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import type { SituationSink } from '../situations.js';
import {
  classifyElevationFailure,
  createServiceElevator,
  elevatedInvocation,
  printedLine,
  shellQuote,
  type ElevationRequest,
  type ServiceElevatorInput,
} from './elevate.js';
import { FakeCommandRunner } from './service-fixture.js';
import { SERVICE_EXIT } from './types.js';

// The elevator is tested with a fake runner only: nothing here asks for the administrator.

class RecordingSink implements SituationSink {
  readonly events: { type: string; payload: unknown }[] = [];
  record<T extends DaemonEventType>(type: T, payload: DaemonEventPayloads[T]): void {
    // The payload must fit its schema, as it would when written to the log.
    validateEventPayload(type, 1, payload);
    this.events.push({ type, payload });
  }
}

const request: ElevationRequest = {
  command: '/usr/bin/loginctl',
  args: ['enable-linger', 'some user'],
  purpose: 'linger',
};

function make(
  overrides: Partial<ServiceElevatorInput>,
  run = new FakeCommandRunner(),
): {
  elevator: ReturnType<typeof createServiceElevator>;
  run: FakeCommandRunner;
  sink: RecordingSink;
} {
  const sink = new RecordingSink();
  const elevator = createServiceElevator({
    platform: 'linux',
    mode: 'run',
    run: run.run,
    hasTerminal: true,
    timeoutMs: 1000,
    record: sink,
    ...overrides,
  });
  return { elevator, run, sink };
}

describe('the method of each system (service.elevate: run)', () => {
  it('Linux: sudo with a terminal, pkexec without', async () => {
    const withTerminal = make({ hasTerminal: true });
    expect(withTerminal.elevator.method).toBe('sudo');
    await expect(withTerminal.elevator.request(request)).resolves.toEqual({
      kind: 'done',
      method: 'sudo',
    });
    expect(withTerminal.run.lines).toEqual(['sudo /usr/bin/loginctl enable-linger some user']);
    expect(withTerminal.run.calls[0]?.args).toEqual([
      '/usr/bin/loginctl',
      'enable-linger',
      'some user',
    ]);

    const noTerminal = make({ hasTerminal: false });
    expect(noTerminal.elevator.method).toBe('pkexec');
    await noTerminal.elevator.request(request);
    expect(noTerminal.run.calls[0]?.command).toBe('pkexec');
    expect(noTerminal.run.calls[0]?.args[0]).toBe('/usr/bin/loginctl');
  });

  it('Windows: PowerShell Start-Process -Verb RunAs, the arguments quoted twice', async () => {
    const { elevator, run } = make({ platform: 'win32' });
    expect(elevator.method).toBe('uac');
    expect(elevator.platform).toBe('windows');
    await elevator.request({
      command: 'C:\\Program Files\\OT\\ot.exe',
      args: ['service', 'install', "it's here"],
      purpose: 'service_install',
    });
    const call = run.calls[0];
    expect(call?.command).toBe('powershell.exe');
    expect(call?.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    const script = call?.args[3] ?? '';
    expect(script).toContain("Start-Process -FilePath 'C:\\Program Files\\OT\\ot.exe'");
    expect(script).toContain("-ArgumentList 'service install \"it''s here\"'");
    expect(script).toContain('-Verb RunAs -Wait -PassThru; exit $p.ExitCode');
  });

  it('macOS: sudo with a terminal, the dialog of osascript without', async () => {
    const withTerminal = make({ platform: 'darwin', hasTerminal: true });
    expect(withTerminal.elevator.method).toBe('sudo');
    expect(withTerminal.elevator.platform).toBe('macos');

    const dialog = make({ platform: 'darwin', hasTerminal: false });
    expect(dialog.elevator.method).toBe('osascript');
    await dialog.elevator.request({
      command: '/usr/local/bin/ot',
      args: ['service', 'install', 'a "b"'],
      purpose: 'service_install',
    });
    const call = dialog.run.calls[0];
    expect(call?.command).toBe('osascript');
    expect(call?.args[0]).toBe('-e');
    expect(call?.args[1]).toBe(
      'do shell script "/usr/local/bin/ot service install \'a \\"b\\"\'" with administrator privileges',
    );
  });

  it('gives the run the timeout of service.elevate_timeout', async () => {
    const seen: (number | undefined)[] = [];
    const elevator = createServiceElevator({
      platform: 'linux',
      mode: 'run',
      hasTerminal: true,
      timeoutMs: 4321,
      run: (_command, _args, options) => {
        seen.push(options?.timeoutMs);
        return Promise.resolve({ code: 0, stdout: '', stderr: '' });
      },
    });
    await elevator.request(request);
    expect(seen).toEqual([4321]);
  });
});

describe('the events of a request', () => {
  it('writes service.elevation_requested before the request and nothing else when it works', async () => {
    const { elevator, sink } = make({});
    await elevator.request(request);
    expect(sink.events).toEqual([
      {
        type: 'service.elevation_requested',
        payload: { platform: 'linux', method: 'sudo', purpose: 'linger' },
      },
    ]);
  });

  it('writes service.elevation_failed with the reason denied when the person says no', async () => {
    const run = new FakeCommandRunner().on('pkexec', {
      code: 126,
      stderr: 'Error executing command as another user: Not authorized',
    });
    const { elevator, sink } = make({ hasTerminal: false }, run);
    const result = await elevator.request(request);
    expect(result).toMatchObject({
      kind: 'failed',
      reason: 'denied',
      method: 'pkexec',
      exitCode: SERVICE_EXIT.elevation_failed,
    });
    expect(sink.events.map((event) => event.type)).toEqual([
      'service.elevation_requested',
      'service.elevation_failed',
    ]);
    expect(sink.events[1]?.payload).toMatchObject({
      platform: 'linux',
      method: 'pkexec',
      purpose: 'linger',
      reason: 'denied',
    });
  });

  it('says no_helper when the program that asks is not there', async () => {
    const run = new FakeCommandRunner().on('sudo', {
      code: -1,
      stderr: 'spawn sudo ENOENT',
      spawnFailed: true,
    });
    const { elevator, sink } = make({}, run);
    await expect(elevator.request(request)).resolves.toMatchObject({
      kind: 'failed',
      reason: 'no_helper',
    });
    expect(sink.events[1]?.payload).toMatchObject({ reason: 'no_helper' });
  });

  it('says failed when the command ran as the administrator and ended with an error', async () => {
    const run = new FakeCommandRunner().on('sudo', { code: 1, stderr: 'enable-linger: boom' });
    const { elevator, sink } = make({}, run);
    const result = await elevator.request(request);
    expect(result).toMatchObject({
      kind: 'failed',
      reason: 'failed',
      detail: 'enable-linger: boom',
    });
    expect(sink.events[1]?.payload).toMatchObject({
      reason: 'failed',
      detail: 'enable-linger: boom',
    });
  });

  it('works with no recorder (ot service has none): the result is the same, nothing is written', async () => {
    const run = new FakeCommandRunner().on('sudo', { code: 1, stderr: 'a password is required' });
    const { elevator } = make({ record: undefined }, run);
    await expect(elevator.request(request)).resolves.toMatchObject({
      kind: 'failed',
      reason: 'denied',
    });
  });

  it('a system with no way to ask is unsupported, with no event and no call', async () => {
    const { elevator, run, sink } = make({ platform: 'freebsd' });
    expect(elevator.platform).toBeUndefined();
    await expect(elevator.request(request)).resolves.toMatchObject({
      kind: 'failed',
      reason: 'unsupported',
    });
    expect(run.calls).toEqual([]);
    expect(sink.events).toEqual([]);
  });
});

describe('service.elevate: print', () => {
  it('returns the command and the exit code, and runs nothing', async () => {
    const { elevator, run, sink } = make({ mode: 'print' });
    expect(elevator.method).toBe('print');
    await expect(elevator.request(request)).resolves.toEqual({
      kind: 'printed',
      line: "sudo /usr/bin/loginctl enable-linger 'some user'",
      exitCode: SERVICE_EXIT.elevation_printed,
    });
    expect(run.calls).toEqual([]);
    expect(sink.events).toEqual([
      {
        type: 'service.elevation_requested',
        payload: { platform: 'linux', method: 'print', purpose: 'linger' },
      },
    ]);
  });

  it('prints the line for each system', () => {
    expect(printedLine('linux', request)).toBe("sudo /usr/bin/loginctl enable-linger 'some user'");
    expect(printedLine('macos', request)).toBe("sudo /usr/bin/loginctl enable-linger 'some user'");
    expect(
      printedLine('windows', {
        command: 'C:\\Program Files\\OT\\ot.exe',
        args: ['service', 'install'],
        purpose: 'service_install',
      }),
    ).toBe('"C:\\Program Files\\OT\\ot.exe" service install');
  });

  it('has no invocation to run', () => {
    expect(elevatedInvocation('print', request)).toBeUndefined();
  });
});

describe('the helpers', () => {
  it('quotes a word for a POSIX shell only when it needs it', () => {
    expect(shellQuote('/usr/bin/ot')).toBe('/usr/bin/ot');
    expect(shellQuote('a b')).toBe("'a b'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(shellQuote('')).toBe("''");
  });

  it('classifies the answers of the helpers', () => {
    const base = { stdout: '', stderr: '' };
    expect(classifyElevationFailure('pkexec', { ...base, code: 126 })).toBe('denied');
    expect(classifyElevationFailure('pkexec', { ...base, code: 127 })).toBe('denied');
    expect(
      classifyElevationFailure('sudo', { ...base, code: 1, stderr: 'Sorry, try again.' }),
    ).toBe('denied');
    expect(
      classifyElevationFailure('osascript', {
        ...base,
        code: 1,
        stderr: 'execution error: User canceled. (-128)',
      }),
    ).toBe('denied');
    expect(
      classifyElevationFailure('uac', {
        ...base,
        code: 1,
        stderr: 'The operation was canceled by the user.',
      }),
    ).toBe('denied');
    expect(classifyElevationFailure('sudo', { ...base, code: 3, stderr: 'broken' })).toBe('failed');
    expect(
      classifyElevationFailure('pkexec', {
        code: -1,
        stdout: '',
        stderr: 'spawn pkexec ENOENT',
        spawnFailed: true,
      }),
    ).toBe('no_helper');
    expect(
      classifyElevationFailure('sudo', {
        code: -1,
        stdout: '',
        stderr: 'Command failed: sudo',
        spawnFailed: true,
      }),
    ).toBe('failed');
  });
});
