// SPDX-License-Identifier: MPL-2.0
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { besideCandidates, otFileName, resolveOt, type ResolveOtOptions } from './ot-resolver.js';

function options(
  existing: readonly string[],
  extra: Partial<ResolveOtOptions> = {},
): ResolveOtOptions {
  return {
    env: {},
    platform: 'linux',
    execPath: join('/opt', 'otheater', 'otheater'),
    exists: (path) => existing.includes(path),
    ...extra,
  };
}

describe('otFileName', () => {
  it('has .exe on Windows only', () => {
    expect(otFileName('win32')).toBe('ot.exe');
    expect(otFileName('linux')).toBe('ot');
    expect(otFileName('darwin')).toBe('ot');
  });
});

describe('resolveOt', () => {
  it('takes OT_DESKTOP_OT first, when the file exists', () => {
    const found = resolveOt(
      options([join('/x', 'ot'), join('/opt', 'otheater', 'ot')], {
        env: { OT_DESKTOP_OT: join('/x', 'ot') },
      }),
    );
    expect(found).toEqual({ command: join('/x', 'ot'), prefix: [], source: 'env' });
  });

  it('ignores OT_DESKTOP_OT when it points nowhere', () => {
    const found = resolveOt(
      options([join('/opt', 'otheater', 'ot')], { env: { OT_DESKTOP_OT: '/nope/ot' } }),
    );
    expect(found?.source).toBe('beside');
  });

  it('prefers the one beside the app', () => {
    const beside = join('/opt', 'otheater', 'bin', 'ot');
    const found = resolveOt(
      options([beside, join('/usr/bin', 'ot')], { env: { PATH: '/usr/bin' } }),
    );
    expect(found).toEqual({ command: beside, prefix: [], source: 'beside' });
  });

  it('looks in the Resources folder of a macOS bundle', () => {
    const exec = '/Applications/OTheater.app/Contents/MacOS/OTheater';
    const wanted = join(
      '/Applications/OTheater.app/Contents/MacOS',
      '..',
      'Resources',
      'bin',
      'ot',
    );
    expect(besideCandidates(exec, 'darwin')).toContain(wanted);
    expect(resolveOt(options([wanted], { platform: 'darwin', execPath: exec }))?.source).toBe(
      'beside',
    );
  });

  it('finds the `otheater` of install.sh next to the folder of the app (Linux and macOS)', () => {
    const linuxExec = '/home/u/.local/share/otheater/bin/desktop/otheater-desktop';
    const linuxOt = join('/home/u/.local/share/otheater/bin/desktop', '..', 'otheater');
    expect(resolveOt(options([linuxOt], { platform: 'linux', execPath: linuxExec }))).toEqual({
      command: linuxOt,
      prefix: [],
      source: 'beside',
    });
    const macExec =
      '/Users/u/.local/share/otheater/bin/desktop/OTheater.app/Contents/MacOS/OTheater';
    const macOt = join(
      '/Users/u/.local/share/otheater/bin/desktop/OTheater.app/Contents/MacOS',
      '..',
      '..',
      '..',
      '..',
      'otheater',
    );
    expect(besideCandidates(macExec, 'darwin')).toContain(macOt);
    expect(resolveOt(options([macOt], { platform: 'darwin', execPath: macExec }))?.source).toBe(
      'beside',
    );
  });

  it('never takes the app itself, also named `otheater`, for the CLI', () => {
    const linuxExec = '/opt/o/bin/desktop/otheater';
    expect(besideCandidates(linuxExec, 'linux')).not.toContain(linuxExec);
    const macExec = '/opt/o/bin/desktop/OTheater.app/Contents/MacOS/otheater';
    expect(besideCandidates(macExec, 'darwin')).not.toContain(macExec);
    expect(
      besideCandidates('C:\\OTheater\\desktop\\otheater.exe', 'win32').every((c) =>
        c.endsWith('ot.exe'),
      ),
    ).toBe(true);
  });

  it('runs the CLI of the workspace under node, not under Electron', () => {
    const cli = join('/repo', 'packages', 'daemon', 'dist', 'cli.js');
    expect(resolveOt(options([cli], { workspaceRoot: '/repo' }))).toEqual({
      command: 'node',
      prefix: [cli],
      source: 'workspace',
    });
    expect(
      resolveOt(
        options([cli], { workspaceRoot: '/repo', env: { OT_DESKTOP_NODE: '/opt/node/bin/node' } }),
      )?.command,
    ).toBe('/opt/node/bin/node');
  });

  it('falls back to the PATH, and to nothing', () => {
    const found = resolveOt(
      options([join('/usr/local/bin', 'ot')], { env: { PATH: '/bin:/usr/local/bin' } }),
    );
    expect(found).toEqual({ command: join('/usr/local/bin', 'ot'), prefix: [], source: 'path' });
    expect(resolveOt(options([], { env: { PATH: '/bin' } }))).toBeUndefined();
    expect(resolveOt(options([]))).toBeUndefined();
  });

  it('splits the PATH of Windows by a semicolon', () => {
    const wanted = join('C:\\tools', 'ot.exe');
    const found = resolveOt(
      options([wanted], {
        platform: 'win32',
        execPath: 'C:\\app\\otheater.exe',
        env: { PATH: 'C:\\win;C:\\tools' },
      }),
    );
    expect(found?.source).toBe('path');
  });
});
