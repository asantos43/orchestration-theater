// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import type { CommandResult, CommandRunner } from '../../service/command-runner.js';
import { parseRegQuery, readInstallScope, sameFolder } from './scope.js';

const INSTALL = 'C:\\Program Files\\OTheater';
const EXE = `${INSTALL}\\bin\\ot.exe`;
const FOLDER_EXE = `${INSTALL}\\ot.exe`;

function reg(scope: string | undefined, dir: string | undefined): string {
  const lines = ['', 'HKEY_LOCAL_MACHINE\\Software\\OTheater'];
  if (dir !== undefined) lines.push(`    InstallDir    REG_SZ    ${dir}`);
  if (scope !== undefined) lines.push(`    InstallScope    REG_SZ    ${scope}`);
  lines.push('');
  return lines.join('\r\n');
}

interface Call {
  readonly command: string;
  readonly args: readonly string[];
}

/** A runner that answers by what is asked: the key of the query (HKLM or HKCU). */
function runner(
  answers: Partial<Record<'HKLM' | 'HKCU', CommandResult>>,
  calls: Call[] = [],
): CommandRunner {
  return (command, args) => {
    calls.push({ command, args });
    const key = args[1]?.startsWith('HKLM') === true ? 'HKLM' : 'HKCU';
    return Promise.resolve(answers[key] ?? { code: 1, stdout: '', stderr: 'not found' });
  };
}

const found = (scope: string | undefined, dir: string | undefined): CommandResult => ({
  code: 0,
  stdout: reg(scope, dir),
  stderr: '',
});

describe('parseRegQuery', () => {
  it('reads the values of the output of reg query', () => {
    const values = parseRegQuery(reg('all', INSTALL));
    expect(values.get('InstallDir')).toBe(INSTALL);
    expect(values.get('InstallScope')).toBe('all');
    expect(values.size).toBe(2);
  });

  it('keeps a value with spaces whole and drops the trailing ones', () => {
    const values = parseRegQuery(`    InstallDir    REG_SZ    C:\\A B\\C   \r\n`);
    expect(values.get('InstallDir')).toBe('C:\\A B\\C');
  });

  it('gives nothing for an output that has no values', () => {
    expect(parseRegQuery('ERROR: the system was unable to find the key').size).toBe(0);
    expect(parseRegQuery('').size).toBe(0);
  });
});

describe('sameFolder', () => {
  it('ignores case, the kind of separator and a trailing one', () => {
    expect(sameFolder('C:\\Program Files\\OTheater', 'c:/program files/otheater/')).toBe(true);
    expect(sameFolder('C:\\Program Files\\OTheater\\', 'C:\\Program Files\\OTheater')).toBe(true);
  });

  it('tells another folder apart', () => {
    expect(sameFolder('C:\\Program Files\\OTheater', 'C:\\Program Files\\OTheater2')).toBe(false);
    expect(sameFolder('C:\\Program Files\\OTheater', 'D:\\Program Files\\OTheater')).toBe(false);
  });
});

describe('readInstallScope', () => {
  it('is HKLM, for all users, when the key is of the folder of the executable', async () => {
    const calls: Call[] = [];
    const info = await readInstallScope({
      platform: 'win32',
      run: runner({ HKLM: found('all', INSTALL) }, calls),
      exe: FOLDER_EXE,
    });
    expect(info).toEqual({ scope: 'all', installDir: INSTALL });
    expect(calls[0]).toEqual({
      command: 'reg.exe',
      args: ['query', 'HKLM\\Software\\OTheater', '/reg:64'],
    });
  });

  it('is HKCU, only for me', async () => {
    const info = await readInstallScope({
      platform: 'win32',
      run: runner({ HKCU: found('user', INSTALL) }),
      exe: FOLDER_EXE,
    });
    expect(info).toEqual({ scope: 'user', installDir: INSTALL });
  });

  it('goes on to HKCU when the HKLM key is of another folder', async () => {
    const info = await readInstallScope({
      platform: 'win32',
      run: runner({ HKLM: found('all', 'D:\\Other'), HKCU: found('user', INSTALL) }),
      exe: FOLDER_EXE,
    });
    expect(info?.scope).toBe('user');
  });

  it('knows nothing when no key is of the folder of the executable (a portable copy)', async () => {
    const info = await readInstallScope({
      platform: 'win32',
      run: runner({ HKLM: found('all', INSTALL) }),
      exe: 'D:\\portable\\ot.exe',
    });
    expect(info).toBeUndefined();
  });

  it('a key of a subfolder is not the install: the executable has to be in the InstallDir', async () => {
    const info = await readInstallScope({
      platform: 'win32',
      run: runner({ HKLM: found('all', INSTALL) }),
      exe: EXE,
    });
    expect(info).toBeUndefined();
  });

  it('lets the key decide when the written scope is odd', async () => {
    const info = await readInstallScope({
      platform: 'win32',
      run: runner({ HKLM: found('weird', INSTALL) }),
      exe: FOLDER_EXE,
    });
    expect(info?.scope).toBe('all');
    const user = await readInstallScope({
      platform: 'win32',
      run: runner({ HKCU: found(undefined, INSTALL) }),
      exe: FOLDER_EXE,
    });
    expect(user?.scope).toBe('user');
  });

  it('skips a key with no InstallDir and a reg.exe that fails', async () => {
    expect(
      await readInstallScope({
        platform: 'win32',
        run: runner({ HKLM: found('all', undefined) }),
        exe: FOLDER_EXE,
      }),
    ).toBeUndefined();
    expect(
      await readInstallScope({
        platform: 'win32',
        run: runner({
          HKLM: { code: -1, stdout: reg('all', INSTALL), stderr: '', spawnFailed: true },
        }),
        exe: FOLDER_EXE,
      }),
    ).toBeUndefined();
  });

  it('never runs reg.exe off Windows', async () => {
    const calls: Call[] = [];
    for (const platform of ['linux', 'darwin'] as const) {
      expect(
        await readInstallScope({
          platform,
          run: runner({ HKLM: found('all', INSTALL) }, calls),
          exe: FOLDER_EXE,
        }),
      ).toBeUndefined();
    }
    expect(calls).toEqual([]);
  });
});
