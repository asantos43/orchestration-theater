// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractTarGz } from '@otheater/daemon/updates/apply/archive';
import { webAssetName } from '@otheater/daemon/updates/manifest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_RELEASE_CONFIG, parseReleaseConfig } from './config.js';
import { discoverAssets } from './manifest.js';
import {
  buildWeb,
  currentCommit,
  stageWeb,
  WEB_NOTICES_NAME,
  WebBuildError,
  webDist,
  type RunWebBuild,
} from './web.js';

let root: string;
let out: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'ot-release-web-'));
  out = path.join(root, 'out');
  await mkdir(path.join(root, 'packages', 'daemon'), { recursive: true });
  await writeFile(
    path.join(root, 'packages', 'daemon', 'package.json'),
    JSON.stringify({ version: '1.2.3' }),
  );
  await writeFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'the licenses of the web\n');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A fake `vite build` output: an index.html and one asset. */
async function fakeDist(folder: string, skip: readonly string[] = []): Promise<string> {
  const files: Record<string, string> = {
    'index.html': '<!doctype html><title>OTheater</title>',
    'assets/app.js': 'console.log(1);',
    'assets/app.js.map': '{}',
  };
  for (const [name, text] of Object.entries(files)) {
    if (skip.includes(name)) continue;
    const file = path.join(folder, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return folder;
}

const base = () =>
  ({ root, target: 'linux-x64', config: DEFAULT_RELEASE_CONFIG, outDir: out }) as const;

describe('buildWeb', () => {
  it('archives dist with the notices and names the archive as the manifest expects', async () => {
    const folder = await fakeDist(webDist(root));
    const record = await buildWeb(base());
    expect(record.archive).toBe(webAssetName('linux-x64', '1.2.3'));
    expect(record.archive).toBe('otheater-web-1.2.3-linux-x64.tar.gz');
    expect(record.notices).toEqual([WEB_NOTICES_NAME]);

    const target = path.join(root, 'extracted');
    const extracted = await extractTarGz(path.join(out, 'linux-x64', record.archive), target);
    expect(extracted.entries).toBe(record.entries);
    // The entries are at the root: the updater and the installers extract them into `web/`.
    expect(await readFile(path.join(target, 'index.html'), 'utf8')).toContain('OTheater');
    expect(await readFile(path.join(target, 'assets', 'app.js'), 'utf8')).toBe('console.log(1);');
    expect(await readFile(path.join(target, WEB_NOTICES_NAME), 'utf8')).toBe(
      'the licenses of the web\n',
    );
    // The same folder is left unpacked beside the executable of the target: the SEA package.
    expect(await readFile(path.join(out, 'linux-x64', 'web', 'index.html'), 'utf8')).toContain(
      'OTheater',
    );
    expect(await readFile(path.join(out, 'linux-x64', 'web', WEB_NOTICES_NAME), 'utf8')).toContain(
      'licenses',
    );
    // What was archived is untouched.
    expect(await readFile(path.join(folder, 'index.html'), 'utf8')).toContain('OTheater');
    const saved = JSON.parse(
      await readFile(path.join(out, 'linux-x64', 'web-record.json'), 'utf8'),
    ) as { archiveSha256: string };
    expect(saved.archiveSha256).toBe(record.archiveSha256);
  });

  it('leaves the archive where discoverAssets finds it as the web kind, for every target', async () => {
    await fakeDist(webDist(root));
    for (const target of ['linux-x64', 'win32-x64', 'darwin-arm64'] as const) {
      await buildWeb({ ...base(), target });
      const found = await discoverAssets(path.join(out, target), '1.2.3');
      expect(found.map((asset) => [asset.platform, asset.kind])).toEqual([[target, 'web']]);
    }
  });

  it('writes the same archive twice', async () => {
    await fakeDist(webDist(root));
    const first = await buildWeb({ ...base(), outDir: path.join(root, 'one') });
    const second = await buildWeb({ ...base(), outDir: path.join(root, 'two') });
    expect(second.archiveSha256).toBe(first.archiveSha256);
  });

  it('takes the version of the config override', async () => {
    await fakeDist(webDist(root));
    const record = await buildWeb({
      ...base(),
      config: parseReleaseConfig({ versionOverride: '9.8.7' }),
    });
    expect(record.archive).toBe('otheater-web-9.8.7-linux-x64.tar.gz');
  });

  it('refuses a build that is not there, with no index.html, with no assets or with no notices file', async () => {
    await expect(buildWeb(base())).rejects.toBeInstanceOf(WebBuildError);
    await expect(buildWeb(base())).rejects.toThrow('pnpm --filter @otheater/web build');

    await fakeDist(webDist(root), ['index.html']);
    await expect(buildWeb(base())).rejects.toThrow('no index.html');
    await rm(webDist(root), { recursive: true, force: true });

    await mkdir(webDist(root), { recursive: true });
    await writeFile(path.join(webDist(root), 'index.html'), '<html></html>');
    await expect(buildWeb(base())).rejects.toThrow('assets are missing');
    await rm(webDist(root), { recursive: true, force: true });

    await fakeDist(webDist(root));
    await rm(path.join(root, 'THIRD_PARTY_NOTICES.md'));
    await expect(buildWeb(base())).rejects.toThrow('THIRD_PARTY_NOTICES.md');
  });

  it('refuses a build that already has a notices file with the name of ours', async () => {
    const folder = await fakeDist(webDist(root));
    await writeFile(path.join(folder, WEB_NOTICES_NAME), 'taken');
    await expect(stageWeb({ root, folder })).rejects.toThrow(WEB_NOTICES_NAME);
  });

  it('runs the build with the version, the commit and the time of the build, then archives what it leaves', async () => {
    const calls: Record<string, string>[] = [];
    const before = process.env.GITHUB_SHA;
    process.env.GITHUB_SHA = 'abc123def4567890';
    const builder: RunWebBuild = (options) => {
      calls.push({ ...options.env });
      fakeDistSync(webDist(options.root));
    };
    const lines: string[] = [];
    let record;
    try {
      record = await buildWeb({
        ...base(),
        build: true,
        builder,
        now: new Date('2026-12-08T15:04:05.678Z'),
        log: (line) => lines.push(line),
      });
    } finally {
      if (before === undefined) delete process.env.GITHUB_SHA;
      else process.env.GITHUB_SHA = before;
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      OT_WEB_VERSION: '1.2.3',
      OT_WEB_COMMIT: 'abc123def4567890',
      OT_WEB_BUILD_TIME: '2026-12-08T15:04:05Z',
    });
    expect(record.archive).toBe('otheater-web-1.2.3-linux-x64.tar.gz');
    expect(lines.join('\n')).toContain('web: building');
  });

  it('does not run the build without `build` (the workflow runs it in its own step)', async () => {
    await fakeDist(webDist(root));
    const builder: RunWebBuild = () => {
      throw new Error('the build must not run');
    };
    await expect(buildWeb({ ...base(), builder })).resolves.toBeDefined();
  });
});

describe('currentCommit', () => {
  it('takes GITHUB_SHA when there is one', () => {
    const before = process.env.GITHUB_SHA;
    process.env.GITHUB_SHA = 'abc123def456';
    try {
      expect(currentCommit(root)).toBe('abc123def456');
    } finally {
      if (before === undefined) delete process.env.GITHUB_SHA;
      else process.env.GITHUB_SHA = before;
    }
  });

  it('is a build error outside a repository, with no GITHUB_SHA', () => {
    const before = process.env.GITHUB_SHA;
    delete process.env.GITHUB_SHA;
    try {
      // `root` is a temporary folder: `git rev-parse HEAD` fails there.
      expect(() => currentCommit(root)).toThrow(WebBuildError);
    } finally {
      if (before !== undefined) process.env.GITHUB_SHA = before;
    }
  });
});

function fakeDistSync(folder: string): void {
  mkdirSync(path.join(folder, 'assets'), { recursive: true });
  writeFileSync(path.join(folder, 'index.html'), '<html></html>');
  writeFileSync(path.join(folder, 'assets', 'app.js'), 'x');
}
