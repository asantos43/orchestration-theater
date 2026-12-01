// SPDX-License-Identifier: MPL-2.0
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../../test-helpers.js';
import { expandHomePath, resolveWebDist } from './dist.js';

describe('expandHomePath', () => {
  const home = join(process.platform === 'win32' ? 'C:\\' : '/', 'home', 'someone');

  it('expands `~` and `~/x` under the home folder', () => {
    expect(expandHomePath('~', home)).toBe(home);
    expect(expandHomePath('~/web/dist', home)).toBe(join(home, 'web', 'dist'));
  });

  it('keeps an absolute path and resolves a relative one against the home folder', () => {
    const absolute = join(home, 'elsewhere');
    expect(expandHomePath(absolute, home)).toBe(absolute);
    expect(expandHomePath('rel/dist', home)).toBe(join(home, 'rel', 'dist'));
  });
});

describe('resolveWebDist', () => {
  let root: string;
  let dispose: () => Promise<void>;

  async function build(...parts: string[]): Promise<string> {
    const dir = join(root, ...parts);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'index.html'), '<!doctype html>');
    return realpath(dir);
  }

  beforeEach(async () => {
    const tmp = await makeTempDataDir();
    root = await realpath(tmp.dir);
    dispose = tmp.dispose;
  });

  afterEach(async () => {
    await dispose();
  });

  it('takes the configured folder when it has an `index.html`, with `~` expanded', async () => {
    const dist = await build('home', 'site');
    expect(await resolveWebDist({ configured: dist, home: root })).toBe(dist);
    expect(await resolveWebDist({ configured: '~/site', home: join(root, 'home') })).toBe(dist);
  });

  it('does not look elsewhere when the configured folder has no `index.html`', async () => {
    // The checkout has a build, but the owner pointed at a folder: the answer is "none".
    await build('packages', 'web', 'dist');
    await mkdir(join(root, 'empty'));
    const moduleUrl = pathToFileURL(
      join(root, 'packages', 'daemon', 'src', 'api', 'web', 'dist.js'),
    ).href;
    expect(
      await resolveWebDist({ configured: join(root, 'empty'), home: root, moduleUrl }),
    ).toBeUndefined();
    expect(
      await resolveWebDist({ configured: join(root, 'missing'), home: root, moduleUrl }),
    ).toBeUndefined();
  });

  it('finds `packages/web/dist` from the place of the module (a checkout)', async () => {
    const dist = await build('packages', 'web', 'dist');
    const moduleUrl = pathToFileURL(
      join(root, 'packages', 'daemon', 'src', 'api', 'web', 'dist.js'),
    ).href;
    expect(
      await resolveWebDist({ home: root, moduleUrl, execPath: join(root, 'bin', 'node') }),
    ).toBe(dist);
  });

  it('finds the `web` folder beside the binary, then its `dist`', async () => {
    const moduleUrl = pathToFileURL(join(root, 'nowhere', 'a', 'b', 'c', 'dist.js')).href;
    const execPath = join(root, 'bin', 'ot');
    const beside = await build('bin', 'web');
    expect(await resolveWebDist({ home: root, moduleUrl, execPath })).toBe(beside);
    const inner = await build('other', 'web', 'dist');
    expect(
      await resolveWebDist({
        home: root,
        moduleUrl,
        execPath: join(root, 'other', 'ot'),
      }),
    ).toBe(inner);
  });

  it('is `undefined` when there is no build anywhere', async () => {
    const moduleUrl = pathToFileURL(join(root, 'nowhere', 'a', 'b', 'c', 'dist.js')).href;
    expect(
      await resolveWebDist({ home: root, moduleUrl, execPath: join(root, 'bin', 'ot') }),
    ).toBeUndefined();
  });
});
