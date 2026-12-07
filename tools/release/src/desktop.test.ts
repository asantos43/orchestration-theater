// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractTarGz } from '@otheater/daemon/updates/apply/archive';
import { desktopAssetName } from '@otheater/daemon/updates/manifest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_RELEASE_CONFIG, parseReleaseConfig, type ReleaseConfig } from './config.js';
import {
  buildDesktop,
  DESKTOP_NOTICES_NAME,
  DesktopBuildError,
  desktopExecutable,
  desktopFolder,
  desktopRequiredFiles,
  type RunPackager,
} from './desktop.js';
import { discoverAssets } from './manifest.js';
import { hostTarget, TARGET_IDS, type TargetId } from './targets.js';

let root: string;
let out: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'ot-release-desktop-'));
  out = path.join(root, 'out');
  await mkdir(path.join(root, 'packages', 'daemon'), { recursive: true });
  await writeFile(
    path.join(root, 'packages', 'daemon', 'package.json'),
    JSON.stringify({ version: '1.2.3' }),
  );
  await mkdir(path.join(root, 'packages', 'desktop'), { recursive: true });
  await writeFile(
    path.join(root, 'packages', 'desktop', 'THIRD_PARTY_NOTICES.md'),
    'Electron MIT license text\n',
  );
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A fake app folder with what the release requires for `target`. */
async function fakeFolder(target: TargetId, skip: readonly string[] = []): Promise<string> {
  const folder = path.join(root, 'app', target);
  for (const required of desktopRequiredFiles(target)) {
    if (skip.includes(required)) continue;
    const file = path.join(folder, required);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `fake ${required}`);
  }
  await mkdir(path.join(folder, 'resources'), { recursive: true });
  await writeFile(path.join(folder, 'resources', 'app.asar'), 'asar');
  return folder;
}

function withShell(shell: 'electron' | 'tauri' | 'off'): ReleaseConfig {
  return parseReleaseConfig({ desktop: { shell } });
}

describe('buildDesktop', () => {
  it('archives the folder, adds the notices and names the archive as the manifest expects', async () => {
    const folder = await fakeFolder('linux-x64');
    const record = await buildDesktop({
      root,
      target: 'linux-x64',
      config: DEFAULT_RELEASE_CONFIG,
      outDir: out,
      folder,
    });
    if (record === undefined) throw new Error('the app was not built');
    expect(record.archive).toBe(desktopAssetName('linux-x64', '1.2.3'));
    expect(record.archive).toBe('otheater-desktop-1.2.3-linux-x64.tar.gz');
    expect(record.notices).toContain(DESKTOP_NOTICES_NAME);

    const archive = path.join(out, 'linux-x64', record.archive);
    const target = path.join(root, 'extracted');
    const extracted = await extractTarGz(archive, target);
    expect(extracted.entries).toBe(record.entries);
    expect(await readFile(path.join(target, 'otheater'), 'utf8')).toBe('fake otheater');
    expect(await readFile(path.join(target, 'resources', 'app.asar'), 'utf8')).toBe('asar');
    expect(await readFile(path.join(target, DESKTOP_NOTICES_NAME), 'utf8')).toBe(
      'Electron MIT license text\n',
    );
    const saved = JSON.parse(
      await readFile(path.join(out, 'linux-x64', 'desktop-record.json'), 'utf8'),
    ) as { archiveSha256: string };
    expect(saved.archiveSha256).toBe(record.archiveSha256);
  });

  it('leaves the archive where discoverAssets finds it as the desktop kind', async () => {
    const folder = await fakeFolder('linux-x64');
    await buildDesktop({
      root,
      target: 'linux-x64',
      config: DEFAULT_RELEASE_CONFIG,
      outDir: out,
      folder,
    });
    const found = await discoverAssets(path.join(out, 'linux-x64'), '1.2.3');
    expect(found.map((asset) => [asset.platform, asset.kind])).toEqual([['linux-x64', 'desktop']]);
  });

  it('writes the same archive twice', async () => {
    const folder = await fakeFolder('linux-x64');
    const options = {
      root,
      target: 'linux-x64',
      config: DEFAULT_RELEASE_CONFIG,
      folder,
    } as const;
    const first = await buildDesktop({ ...options, outDir: path.join(root, 'one') });
    const second = await buildDesktop({ ...options, outDir: path.join(root, 'two') });
    expect(second?.archiveSha256).toBe(first?.archiveSha256);
  });

  it('takes the version of the config override', async () => {
    const folder = await fakeFolder('linux-x64');
    const record = await buildDesktop({
      root,
      target: 'linux-x64',
      config: parseReleaseConfig({ versionOverride: '9.8.7' }),
      outDir: out,
      folder,
    });
    expect(record?.archive).toBe('otheater-desktop-9.8.7-linux-x64.tar.gz');
  });

  it('builds nothing when desktop.shell is off', async () => {
    const lines: string[] = [];
    const record = await buildDesktop({
      root,
      target: 'linux-x64',
      config: withShell('off'),
      outDir: out,
      folder: await fakeFolder('linux-x64'),
      log: (line) => lines.push(line),
    });
    expect(record).toBeUndefined();
    expect(lines.join('\n')).toContain('off');
  });

  it('refuses the reserved shell tauri', async () => {
    await expect(
      buildDesktop({
        root,
        target: 'linux-x64',
        config: withShell('tauri'),
        outDir: out,
        folder: await fakeFolder('linux-x64'),
      }),
    ).rejects.toBeInstanceOf(DesktopBuildError);
  });

  it('refuses a folder without the executable or without the licenses of Electron and Chromium', async () => {
    for (const missing of desktopRequiredFiles('linux-x64')) {
      const folder = await fakeFolder('linux-x64', [missing]);
      await expect(
        buildDesktop({
          root,
          target: 'linux-x64',
          config: DEFAULT_RELEASE_CONFIG,
          outDir: out,
          folder,
        }),
        missing,
      ).rejects.toThrow(missing);
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('refuses a folder that is not there and a missing notices file of the repository', async () => {
    await expect(
      buildDesktop({
        root,
        target: 'linux-x64',
        config: DEFAULT_RELEASE_CONFIG,
        outDir: out,
        folder: path.join(root, 'nothing'),
      }),
    ).rejects.toBeInstanceOf(DesktopBuildError);
    const folder = await fakeFolder('linux-x64');
    await rm(path.join(root, 'packages', 'desktop', 'THIRD_PARTY_NOTICES.md'));
    await expect(
      buildDesktop({
        root,
        target: 'linux-x64',
        config: DEFAULT_RELEASE_CONFIG,
        outDir: out,
        folder,
      }),
    ).rejects.toThrow('THIRD_PARTY_NOTICES.md');
  });

  it('refuses a folder that already has a notices file with the name of ours', async () => {
    const folder = await fakeFolder('linux-x64');
    await writeFile(path.join(folder, DESKTOP_NOTICES_NAME), 'taken');
    await expect(
      buildDesktop({
        root,
        target: 'linux-x64',
        config: DEFAULT_RELEASE_CONFIG,
        outDir: out,
        folder,
      }),
    ).rejects.toThrow(DESKTOP_NOTICES_NAME);
  });

  it('builds a target on its own platform only (without the folder seam)', async () => {
    const host = hostTarget();
    const other = TARGET_IDS.find((id) => id !== host) ?? 'linux-x64';
    await expect(
      buildDesktop({
        root,
        target: other,
        config: DEFAULT_RELEASE_CONFIG,
        outDir: out,
        packager: () => {
          throw new Error('the packager must not run');
        },
      }),
    ).rejects.toThrow('own platform');
  });

  it.skipIf(hostTarget() === undefined)(
    'runs the packager with the target and the version and archives the folder it leaves',
    async () => {
      const target = hostTarget();
      if (target === undefined) return;
      const calls: { target: TargetId; version: string }[] = [];
      const packager: RunPackager = (options) => {
        calls.push({ target: options.target, version: options.version });
        const folder = desktopFolder(options.root, options.target);
        for (const required of desktopRequiredFiles(options.target)) {
          mkdirSync(path.dirname(path.join(folder, required)), { recursive: true });
          writeFileSync(path.join(folder, required), 'x');
        }
      };
      const record = await buildDesktop({
        root,
        target,
        config: DEFAULT_RELEASE_CONFIG,
        outDir: out,
        packager,
      });
      expect(calls).toEqual([{ target, version: '1.2.3' }]);
      expect(record?.archive).toBe(desktopAssetName(target, '1.2.3'));
    },
  );
});

describe('the paths of the app folder', () => {
  it('has an executable and a folder for each target', () => {
    expect(desktopExecutable('win32-x64')).toBe('otheater.exe');
    expect(desktopExecutable('linux-x64')).toBe('otheater');
    expect(desktopExecutable('darwin-arm64')).toBe('OTheater.app/Contents/MacOS/OTheater');
    expect(desktopFolder('/r', 'linux-x64')).toBe(
      path.join('/r', 'packages', 'desktop', 'out', 'OTheater-linux-x64'),
    );
    for (const target of TARGET_IDS) {
      expect(desktopRequiredFiles(target)).toContain('LICENSES.chromium.html');
    }
  });
});
