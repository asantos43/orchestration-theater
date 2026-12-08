// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { UpdateStaging } from './staging.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function staging(): Promise<UpdateStaging> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-staging-'));
  dirs.push(dir);
  return new UpdateStaging(join(dir, 'staging'));
}

async function store(s: UpdateStaging, version: string, bytes = 'exe'): Promise<void> {
  const partial = await s.partialPath();
  await writeFile(partial, bytes);
  await s.commit({
    version,
    channel: 'stable',
    platform: 'linux-x64',
    asset: {
      platform: 'linux-x64',
      kind: 'exe',
      name: `ot-${version}`,
      size: bytes.length,
      sha256: 'c'.repeat(64),
    },
    partial,
    manifest: Buffer.from('{}'),
    signature: 'sig',
    storedAt: 1,
  });
}

describe('the staging folder', () => {
  it('keeps a checked download with its manifest and signature, and nothing else', async () => {
    const s = await staging();
    await store(s, '1.0.0');
    expect(await readdir(s.dir)).toEqual(['1.0.0']);
    expect((await readdir(join(s.dir, '1.0.0'))).sort()).toEqual([
      'manifest.json',
      'manifest.json.sig',
      'ot-1.0.0',
      'ready.json',
    ]);
    const ready = await s.ready();
    expect(ready).toMatchObject({ version: '1.0.0', platform: 'linux-x64' });
    if (process.platform !== 'win32') {
      expect((await stat(ready?.file ?? '')).mode & 0o777).toBe(0o700);
    }
  });

  it('gives back the manifest and the signature as they were stored', async () => {
    const s = await staging();
    await store(s, '1.0.0');
    const read = await s.readManifest('1.0.0');
    expect(read.bytes.toString()).toBe('{}');
    expect(read.signature).toBe('sig');
    await expect(s.readManifest('2.0.0')).rejects.toMatchObject({ reason: 'bad_manifest' });
    // A name that is not a version never reaches the file system.
    await expect(s.readManifest('../x')).rejects.toMatchObject({ reason: 'bad_manifest' });
  });

  it('a newer version replaces the older', async () => {
    const s = await staging();
    await store(s, '1.0.0');
    await store(s, '1.1.0');
    expect(await readdir(s.dir)).toEqual(['1.1.0']);
    expect((await s.ready())?.version).toBe('1.1.0');
  });

  it('a damaged version is not offered', async () => {
    const s = await staging();
    await store(s, '1.0.0', 'exe');
    await writeFile(join(s.dir, '1.0.0', 'ot-1.0.0'), 'cut-short');
    expect(await s.ready()).toBeUndefined();
    await mkdir(join(s.dir, '2.0.0'));
    expect(await s.ready()).toBeUndefined();
  });

  it('discard and sweep remove what was not finished, and only that', async () => {
    const s = await staging();
    await store(s, '1.0.0');
    const partial = await s.partialPath();
    await writeFile(partial, 'half');
    await s.discard(partial);
    await s.discard(partial);
    await writeFile(await s.partialPath(), 'left');
    await mkdir(join(s.dir, '.incoming-x'));
    await s.sweep();
    expect(await readdir(s.dir)).toEqual(['1.0.0']);
    expect(await readFile(join(s.dir, '1.0.0', 'ot-1.0.0'), 'utf8')).toBe('exe');
  });

  it('a folder that does not exist is empty', async () => {
    const s = await staging();
    expect(await s.ready()).toBeUndefined();
    await s.sweep();
  });
});

describe('the staging folder with the desktop app (Phase 13, P8)', () => {
  async function storeWithApp(s: UpdateStaging, version: string, app: string): Promise<void> {
    const partial = await s.partialPath();
    await writeFile(partial, 'exe');
    const appPartial = await s.partialPath();
    await writeFile(appPartial, app);
    await s.commit({
      version,
      channel: 'stable',
      platform: 'linux-x64',
      asset: {
        platform: 'linux-x64',
        kind: 'exe',
        name: `ot-${version}`,
        size: 3,
        sha256: 'c'.repeat(64),
      },
      desktop: {
        asset: {
          platform: 'linux-x64',
          kind: 'desktop',
          name: `app-${version}.tar.gz`,
          size: app.length,
          sha256: 'd'.repeat(64),
        },
        partial: appPartial,
      },
      partial,
      manifest: Buffer.from('{}'),
      signature: 'sig',
      storedAt: 1,
    });
  }

  it('keeps the archive of the app beside the executable, and gives both back', async () => {
    const s = await staging();
    await storeWithApp(s, '1.0.0', 'the app');
    expect((await readdir(join(s.dir, '1.0.0'))).sort()).toEqual([
      'app-1.0.0.tar.gz',
      'manifest.json',
      'manifest.json.sig',
      'ot-1.0.0',
      'ready.json',
    ]);
    const ready = await s.ready();
    expect(ready?.desktop).toMatchObject({ name: 'app-1.0.0.tar.gz', sha256: 'd'.repeat(64) });
    expect(await readFile(ready?.desktopFile ?? '', 'utf8')).toBe('the app');
    if (process.platform !== 'win32') {
      expect((await stat(ready?.desktopFile ?? '')).mode & 0o777).toBe(0o600);
    }
  });

  it('a version stored without the app has no archive to give back', async () => {
    const s = await staging();
    await store(s, '1.0.0');
    const ready = await s.ready();
    expect(ready?.desktop).toBeUndefined();
    expect(ready?.desktopFile).toBeUndefined();
  });

  it('an archive that was cut short makes the whole version not offered', async () => {
    const s = await staging();
    await storeWithApp(s, '1.0.0', 'the app');
    await writeFile(join(s.dir, '1.0.0', 'app-1.0.0.tar.gz'), 'cut');
    expect(await s.ready()).toBeUndefined();
  });
});

describe('the staging folder with the web interface (Phase 13, P7b)', () => {
  async function storeWithWeb(s: UpdateStaging, version: string, web: string): Promise<void> {
    const partial = await s.partialPath();
    await writeFile(partial, 'exe');
    const webPartial = await s.partialPath();
    await writeFile(webPartial, web);
    await s.commit({
      version,
      channel: 'stable',
      platform: 'linux-x64',
      asset: {
        platform: 'linux-x64',
        kind: 'exe',
        name: `ot-${version}`,
        size: 3,
        sha256: 'c'.repeat(64),
      },
      web: {
        asset: {
          platform: 'linux-x64',
          kind: 'web',
          name: `web-${version}.tar.gz`,
          size: web.length,
          sha256: 'e'.repeat(64),
        },
        partial: webPartial,
      },
      partial,
      manifest: Buffer.from('{}'),
      signature: 'sig',
      storedAt: 1,
    });
  }

  it('keeps the archive of the web beside the executable, and gives both back', async () => {
    const s = await staging();
    await storeWithWeb(s, '1.0.0', 'the web');
    expect((await readdir(join(s.dir, '1.0.0'))).sort()).toEqual([
      'manifest.json',
      'manifest.json.sig',
      'ot-1.0.0',
      'ready.json',
      'web-1.0.0.tar.gz',
    ]);
    const ready = await s.ready();
    expect(ready?.web).toMatchObject({ name: 'web-1.0.0.tar.gz', sha256: 'e'.repeat(64) });
    expect(await readFile(ready?.webFile ?? '', 'utf8')).toBe('the web');
  });

  it('a version stored without the web has no archive to give back', async () => {
    const s = await staging();
    await store(s, '1.0.0');
    const ready = await s.ready();
    expect(ready?.web).toBeUndefined();
    expect(ready?.webFile).toBeUndefined();
  });

  it('an archive that was cut short makes the whole version not offered', async () => {
    const s = await staging();
    await storeWithWeb(s, '1.0.0', 'the web');
    await writeFile(join(s.dir, '1.0.0', 'web-1.0.0.tar.gz'), 'cut');
    expect(await s.ready()).toBeUndefined();
  });
});
