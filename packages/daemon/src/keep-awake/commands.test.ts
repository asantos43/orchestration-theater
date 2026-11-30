// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  ES_CONTINUOUS_SYSTEM_REQUIRED,
  isKeepAwakePlatform,
  KEEP_AWAKE_DEFAULT_REASON,
  KEEP_AWAKE_REASON_MAX,
  keepAwakeCommandFor,
  linuxCommand,
  macCommand,
  sanitizeReason,
  windowsCommand,
  windowsScript,
} from './commands.js';

describe('sanitizeReason', () => {
  it('keeps a plain text as it is', () => {
    expect(sanitizeReason('workflow daily-report')).toBe('workflow daily-report');
  });

  it('turns line breaks, tabs and control characters into single spaces and trims', () => {
    expect(sanitizeReason('  a\nb\t\tc\u0000d  ')).toBe('a b c d');
  });

  it('falls back to the default when nothing readable is left', () => {
    expect(sanitizeReason('')).toBe(KEEP_AWAKE_DEFAULT_REASON);
    expect(sanitizeReason(' \n\t\u0007 ')).toBe(KEEP_AWAKE_DEFAULT_REASON);
  });

  it('cuts a long text without breaking a surrogate pair', () => {
    const long = '\u{1F600}'.repeat(KEEP_AWAKE_REASON_MAX + 30);
    const cut = sanitizeReason(long);
    expect(Array.from(cut)).toHaveLength(KEEP_AWAKE_REASON_MAX);
    expect(cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
  });

  it('leaves shell characters alone: they are one argument, never a command line', () => {
    expect(sanitizeReason('a; rm -rf / && $(x) `y`')).toBe('a; rm -rf / && $(x) `y`');
  });
});

describe('linuxCommand', () => {
  it('is systemd-inhibit with an argument array and no shell', () => {
    const command = linuxCommand('workflow daily-report', 4242);
    expect(command.cmd).toBe('systemd-inhibit');
    expect(command.args).toEqual([
      '--what=sleep:idle',
      '--who=OTheater',
      '--why=workflow daily-report',
      '--mode=block',
      'tail',
      '--pid=4242',
      '-f',
      '/dev/null',
    ]);
    expect(command.adapterId).toBe('systemd-inhibit');
  });

  it('puts a hostile reason in ONE argument, cleaned', () => {
    const { args } = linuxCommand('x\n--mode=delay', 1);
    expect(args).toHaveLength(8);
    expect(args[2]).toBe('--why=x --mode=delay');
  });

  it('passes the session bus variables and nothing secret', () => {
    const { envNames } = linuxCommand('x', 1);
    expect(envNames).toContain('DBUS_SYSTEM_BUS_ADDRESS');
    expect(envNames).toContain('PATH');
    expect(envNames.some((name) => /KEY|TOKEN|SECRET|PASSWORD/i.test(name))).toBe(false);
  });
});

describe('linuxCommand: the daemon pid', () => {
  it('ends with the daemon: tail follows /dev/null until that pid ends (SIGKILL included)', () => {
    const { args } = linuxCommand('x', 99);
    expect(args.slice(-4)).toEqual(['tail', '--pid=99', '-f', '/dev/null']);
    expect(args).not.toContain('sleep');
  });

  it('refuses a pid that is not a positive integer', () => {
    for (const pid of [0, -1, 1.5, Number.NaN]) {
      expect(() => linuxCommand('x', pid)).toThrow(RangeError);
    }
  });
});

describe('macCommand', () => {
  it('is caffeinate -i -w <daemon pid>', () => {
    const command = macCommand(4242);
    expect(command.cmd).toBe('caffeinate');
    expect(command.args).toEqual(['-i', '-w', '4242']);
  });

  it('refuses a pid that is not a positive integer', () => {
    for (const pid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => macCommand(pid)).toThrow(RangeError);
    }
  });
});

describe('windowsCommand', () => {
  function decoded(pid: number): string {
    const { args } = windowsCommand(pid);
    const encoded = args[args.length - 1] ?? '';
    return Buffer.from(encoded, 'base64').toString('utf16le');
  }

  it('is PowerShell with the encoded script as the last argument', () => {
    const command = windowsCommand(77);
    expect(command.cmd).toBe('powershell.exe');
    expect(command.args.slice(0, 4)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
    ]);
    expect(command.args).toHaveLength(5);
  });

  it('encodes the script as base64 of UTF-16LE (round trip)', () => {
    expect(decoded(77)).toBe(windowsScript(77));
  });

  it('calls SetThreadExecutionState with ES_CONTINUOUS | ES_SYSTEM_REQUIRED and waits for the daemon', () => {
    const script = windowsScript(77);
    expect(ES_CONTINUOUS_SYSTEM_REQUIRED).toBe(0x80000001);
    expect(script).toContain('Add-Type');
    expect(script).toContain('SetThreadExecutionState');
    expect(script).toContain(`[uint32]${String(0x80000001)}`);
    expect(script).toContain('Wait-Process -Id 77');
    expect(script).toContain("$ErrorActionPreference = 'Stop'");
  });

  it('refuses a pid that is not a positive integer', () => {
    expect(() => windowsScript(0)).toThrow(RangeError);
    expect(() => windowsCommand(-3)).toThrow(RangeError);
  });

  it('passes the variables PowerShell needs to start', () => {
    const { envNames } = windowsCommand(1);
    expect(envNames).toEqual(expect.arrayContaining(['SystemRoot', 'PATH', 'TEMP']));
  });
});

describe('keepAwakeCommandFor', () => {
  it('picks the command of each platform', () => {
    expect(keepAwakeCommandFor('linux', 'x', 10)?.cmd).toBe('systemd-inhibit');
    expect(keepAwakeCommandFor('darwin', 'x', 10)?.cmd).toBe('caffeinate');
    expect(keepAwakeCommandFor('win32', 'x', 10)?.cmd).toBe('powershell.exe');
  });

  it('has no command for any other platform', () => {
    expect(keepAwakeCommandFor('freebsd', 'x', 10)).toBeUndefined();
    expect(keepAwakeCommandFor('aix', 'x', 10)).toBeUndefined();
  });

  it('knows which platforms have an adapter', () => {
    expect(isKeepAwakePlatform('linux')).toBe(true);
    expect(isKeepAwakePlatform('darwin')).toBe(true);
    expect(isKeepAwakePlatform('win32')).toBe(true);
    expect(isKeepAwakePlatform('freebsd')).toBe(false);
    expect(isKeepAwakePlatform('toString')).toBe(false);
  });
});
