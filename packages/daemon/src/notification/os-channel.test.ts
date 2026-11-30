// SPDX-License-Identifier: MPL-2.0
import { NotificationMessageSchema, type ParsedNotificationMessage } from '@otheater/core';
import { describe, expect, it } from 'vitest';
import type { NotificationOsMode } from '../config.js';
import type { CommandResult, CommandRunner } from '../service/command-runner.js';
import {
  createOsNotificationChannel,
  escapeAppleScript,
  hasGraphicalSession,
  linuxCommand,
  macCommand,
  windowsCommand,
  windowsScript,
} from './os-channel.js';

/**
 * The `os` channel with a fake runner: nothing here ever starts `notify-send`, `osascript` or
 * `powershell` for real. What is checked is the command that would run, how its text is escaped
 * and what the channel does without a graphical session.
 */

const message = (extra: Record<string, unknown> = {}): ParsedNotificationMessage =>
  NotificationMessageSchema.parse({
    kind: 'finished',
    severity: 'info',
    title: 'The nightly run finished',
    body: 'All 12 tasks are done.',
    ...extra,
  });

interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly timeoutMs: number | undefined;
}

function fakeRunner(result: Partial<CommandResult> = {}): { runner: CommandRunner; calls: Call[] } {
  const calls: Call[] = [];
  const runner: CommandRunner = (command, args, options) => {
    calls.push({ command, args: [...args], timeoutMs: options?.timeoutMs });
    return Promise.resolve({ code: 0, stdout: '', stderr: '', ...result });
  };
  return { runner, calls };
}

function channelOf(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
  options: { mode?: NotificationOsMode; result?: Partial<CommandResult>; timeoutMs?: number } = {},
) {
  const fake = fakeRunner(options.result);
  const channel = createOsNotificationChannel({
    mode: () => options.mode ?? 'when_graphical',
    runner: fake.runner,
    platform,
    env,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return { channel, calls: fake.calls };
}

describe('the graphical session', () => {
  it('on Linux, needs DISPLAY, WAYLAND_DISPLAY or DBUS_SESSION_BUS_ADDRESS, not empty', () => {
    expect(hasGraphicalSession('linux', {})).toBe(false);
    expect(hasGraphicalSession('linux', { DISPLAY: '' })).toBe(false);
    expect(hasGraphicalSession('linux', { DISPLAY: ':0' })).toBe(true);
    expect(hasGraphicalSession('linux', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(true);
    expect(hasGraphicalSession('linux', { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/x' })).toBe(
      true,
    );
  });

  it('on macOS and Windows is taken as there; an unknown system has none', () => {
    expect(hasGraphicalSession('darwin', {})).toBe(true);
    expect(hasGraphicalSession('win32', {})).toBe(true);
    expect(hasGraphicalSession('freebsd', { DISPLAY: ':0' })).toBe(false);
  });
});

describe('the command on Linux', () => {
  it('is notify-send with the arguments in an array, `--` before the text, the urgency by severity', () => {
    expect(linuxCommand(message())).toEqual({
      command: 'notify-send',
      args: [
        '--app-name=OTheater',
        '--urgency=low',
        '--',
        'The nightly run finished',
        'All 12 tasks are done.',
      ],
    });
    expect(linuxCommand(message({ severity: 'warning' })).args).toContain('--urgency=normal');
    expect(linuxCommand(message({ severity: 'error' })).args).toContain('--urgency=critical');
  });

  it('keeps a text that looks like a flag, a quote or a shell line as plain text in one argument', () => {
    const { args } = linuxCommand(
      message({ title: '--urgency=critical', body: '$(rm -rf ~); `id` "x" \'y\' | tee' }),
    );
    expect(args.slice(2)).toEqual([
      '--',
      '--urgency=critical',
      '$(rm -rf ~); `id` "x" \'y\' | tee',
    ]);
    expect(args).toHaveLength(5);
  });

  it('turns line breaks into spaces and drops the other control characters', () => {
    const body = ['one\ntwo\r\nthree', '\u0007', '\u001b', '[31mred'].join('');
    const { args } = linuxCommand(message({ body }));
    expect(args[4]).toBe('one two three[31mred');
  });
});

describe('the command on macOS', () => {
  it('is osascript -e with one display notification script, in one argument', () => {
    expect(macCommand(message())).toEqual({
      command: 'osascript',
      args: [
        '-e',
        'display notification "All 12 tasks are done." with title "The nightly run finished"',
      ],
    });
  });

  it('escapes the backslash and the double quote, so the text cannot leave its string', () => {
    expect(escapeAppleScript('say "hi" \\ done')).toBe('say \\"hi\\" \\\\ done');
    const { args } = macCommand(
      message({ title: 'a" & (do shell script "id") & "', body: 'b\\" end' }),
    );
    const script = args[1] ?? '';
    expect(script).toBe(
      'display notification "b\\\\\\" end" with title "a\\" & (do shell script \\"id\\") & \\""',
    );
    // Every quote of the text is escaped: the only bare quotes are the four that wrap the two strings.
    expect(script.replace(/\\\\/g, '').replace(/\\"/g, '').match(/"/g)).toHaveLength(4);
  });
});

describe('the command on Windows', () => {
  const decoded = (text: ParsedNotificationMessage): string => {
    const { args } = windowsCommand(text);
    return Buffer.from(args[3] ?? '', 'base64').toString('utf16le');
  };

  it('is powershell.exe with the script encoded, and no text of the message outside base64', () => {
    const built = windowsCommand(message());
    expect(built.command).toBe('powershell.exe');
    expect(built.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    expect(decoded(message())).toBe(windowsScript(message()));
    expect(windowsScript(message())).not.toContain('nightly');
    expect(windowsScript(message())).toContain(
      Buffer.from('The nightly run finished', 'utf8').toString('base64'),
    );
  });

  it('cannot be reached by a quote, a dollar sign or a backtick of the text', () => {
    const hostile = message({
      title: `'; Remove-Item -Recurse C:\\ ; '`,
      body: '$(Get-Process) `n "x" </text><text>',
    });
    const script = decoded(hostile);
    expect(script).not.toContain('Remove-Item');
    expect(script).not.toContain('Get-Process');
    expect(script).toContain('InnerText = $title');
  });
});

describe('the os channel', () => {
  it('runs notify-send on Linux with a session and says sent', async () => {
    const { channel, calls } = channelOf('linux', { DISPLAY: ':0' }, { timeoutMs: 2500 });
    expect(await channel.deliver(message())).toEqual([{ channel: 'os', status: 'sent' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('notify-send');
    expect(calls[0]?.timeoutMs).toBe(2500);
  });

  it('runs osascript on macOS and powershell.exe on Windows', async () => {
    const mac = channelOf('darwin', {});
    expect(await mac.channel.deliver(message())).toEqual([{ channel: 'os', status: 'sent' }]);
    expect(mac.calls[0]?.command).toBe('osascript');
    const windows = channelOf('win32', {});
    expect(await windows.channel.deliver(message())).toEqual([{ channel: 'os', status: 'sent' }]);
    expect(windows.calls[0]?.command).toBe('powershell.exe');
  });

  it('skips with no_session, and runs nothing, when Linux has no graphical session', async () => {
    const { channel, calls } = channelOf('linux', {});
    const [delivery] = await channel.deliver(message());
    expect(delivery).toMatchObject({ channel: 'os', status: 'failed', reason: 'no_session' });
    expect(calls).toHaveLength(0);
  });

  it('with the mode always, tries without looking for a session', async () => {
    const { channel, calls } = channelOf('linux', {}, { mode: 'always' });
    expect(await channel.deliver(message())).toEqual([{ channel: 'os', status: 'sent' }]);
    expect(calls).toHaveLength(1);
  });

  it('with the mode off, gives no delivery and runs nothing', async () => {
    const { channel, calls } = channelOf('linux', { DISPLAY: ':0' }, { mode: 'off' });
    expect(await channel.deliver(message())).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('says unsupported for a system with no command and for a program that is not there', async () => {
    const unknown = channelOf('freebsd', {}, { mode: 'always' });
    expect((await unknown.channel.deliver(message()))[0]).toMatchObject({
      status: 'failed',
      reason: 'unsupported',
    });
    const missing = channelOf(
      'linux',
      { DISPLAY: ':0' },
      { result: { code: -1, stderr: 'spawn notify-send ENOENT', spawnFailed: true } },
    );
    expect((await missing.channel.deliver(message()))[0]).toMatchObject({
      status: 'failed',
      reason: 'unsupported',
    });
  });

  it('says failed, with the code and no output of the program, when it ends badly', async () => {
    const { channel } = channelOf(
      'linux',
      { DISPLAY: ':0' },
      { result: { code: 1, stderr: 'secret detail from the program' } },
    );
    const [delivery] = await channel.deliver(message());
    expect(delivery).toMatchObject({
      status: 'failed',
      reason: 'failed',
      detail: 'notify-send ended with code 1',
    });
  });

  it('declares the port it implements', () => {
    const { channel } = channelOf('linux', {});
    expect(channel).toMatchObject({
      id: 'os',
      channel: 'os',
      implements: { port: 'Notifier', range: '^0.1.0' },
    });
  });
});
