// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  AppNotFoundError,
  DEFAULT_APP_DIR_LINUX,
  findArchives,
  resolveAppDir,
  scanApp,
} from './app.js';
import { buildAsar } from './synthetic-asar.js';

const root = mkdtempSync(join(tmpdir(), 'otheater-keymap-check-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string): string {
  const dir = join(root, name);
  mkdirSync(join(dir, 'resources'), { recursive: true });
  writeFileSync(
    join(dir, 'resources', 'app.asar'),
    buildAsar({
      'package.json': '{"name":"demo","version":"9.8.7"}',
      '.vite/build/main.js': 'x={label:"Find",accelerator:"CmdOrCtrl+F"};',
      'node_modules/dep/index.js': 'y={label:"Skip",accelerator:"CmdOrCtrl+S"};',
    }),
  );
  writeFileSync(
    join(dir, 'resources', 'ui.asar'),
    buildAsar({
      'assets/ui.js':
        'const K={demo_open:{description:"x",shortcut:{bindings:[{key:"o",modifiers:["cmd"],platform:"mac"}]}}};',
    }),
  );
  writeFileSync(join(dir, 'version'), '1.2.3\n');
  return dir;
}

describe('app folder', () => {
  it('takes the argument first, then the variable, then the Linux default', () => {
    expect(resolveAppDir('/a', { OT_CLAUDE_DESKTOP_DIR: '/b' }, 'linux')).toBe('/a');
    expect(resolveAppDir(undefined, { OT_CLAUDE_DESKTOP_DIR: '/b' }, 'linux')).toBe('/b');
    expect(resolveAppDir(undefined, {}, 'linux')).toBe(DEFAULT_APP_DIR_LINUX);
    expect(DEFAULT_APP_DIR_LINUX).toBe('/usr/lib/claude-desktop');
  });

  it('has no default on the other platforms', () => {
    expect(() => resolveAppDir(undefined, {}, 'darwin')).toThrow(AppNotFoundError);
    expect(() => resolveAppDir(undefined, {}, 'win32')).toThrow(AppNotFoundError);
  });

  it('finds the archives in the folder, in resources, or as a file', () => {
    const dir = makeApp('find');
    expect(findArchives(dir).map((p) => p.slice(dir.length))).toEqual([
      expect.stringMatching(/app\.asar$/),
      expect.stringMatching(/ui\.asar$/),
    ]);
    expect(findArchives(join(dir, 'resources'))).toHaveLength(2);
    expect(findArchives(join(dir, 'resources', 'app.asar'))).toEqual([
      join(dir, 'resources', 'app.asar'),
    ]);
  });

  it('says so when the folder or the archives are not there', () => {
    expect(() => findArchives(join(root, 'missing'))).toThrow(AppNotFoundError);
    mkdirSync(join(root, 'empty'));
    expect(() => findArchives(join(root, 'empty'))).toThrow(AppNotFoundError);
  });

  it('scans the archives for the shortcuts and reads the versions', () => {
    const scan = scanApp(makeApp('scan'));
    expect(scan.version).toEqual({ app: '9.8.7', runtime: '1.2.3' });
    expect(scan.archives).toHaveLength(2);
    // The script of node_modules is not read.
    expect(scan.scripts).toBe(2);
    const ids = scan.bindings.map((b) => `${b.source}:${b.id}:${b.platform}:${b.combo}`);
    expect(ids).toContain('menu:find:non-mac:Ctrl+F');
    expect(ids).toContain('registry:demo_open:mac:Cmd+O');
    expect(ids.some((id) => id.includes('skip'))).toBe(false);
  });
});
