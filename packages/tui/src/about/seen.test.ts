// SPDX-License-Identifier: MPL-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileAboutSeenStore, MemoryAboutSeenStore, aboutSeenFile } from './seen.js';

/** The "already seen" of the splash of the first run (`ui.about.splash: first_run`, N404). */

let folder = '';

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'ot-about-seen-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('MemoryAboutSeenStore', () => {
  it('starts not seen and is seen after the mark', async () => {
    const store = new MemoryAboutSeenStore();
    expect(await store.seen()).toBe(false);
    await store.mark();
    expect(await store.seen()).toBe(true);
  });

  it('can start as seen', async () => {
    expect(await new MemoryAboutSeenStore(true).seen()).toBe(true);
  });
});

describe('FileAboutSeenStore', () => {
  it('the file lives in the tui folder of the data folder', () => {
    expect(aboutSeenFile(join('data', 'ot'))).toBe(join('data', 'ot', 'tui', 'about-seen.json'));
  });

  it('a missing file is not seen, and the mark writes it', async () => {
    const path = aboutSeenFile(folder);
    const store = new FileAboutSeenStore(path);
    expect(await store.seen()).toBe(false);
    await store.mark();
    expect(await store.seen()).toBe(true);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 1, seen: true });
    // Another store over the same file (the next start of the TUI) sees it.
    expect(await new FileAboutSeenStore(path).seen()).toBe(true);
  });

  it('a file that cannot be read as the mark says not seen', async () => {
    const path = aboutSeenFile(folder);
    await mkdir(join(folder, 'tui'), { recursive: true });
    for (const text of ['', 'not json', 'null', '{"seen":"yes"}', '[]']) {
      await writeFile(path, text);
      expect(await new FileAboutSeenStore(path).seen()).toBe(false);
    }
  });

  it('a mark that cannot be written is lost without an error', async () => {
    // The parent of the file is a file, so the folder cannot be made.
    const blocker = join(folder, 'blocker');
    await writeFile(blocker, 'x');
    const store = new FileAboutSeenStore(join(blocker, 'tui', 'about-seen.json'));
    await expect(store.mark()).resolves.toBeUndefined();
    expect(await store.seen()).toBe(false);
  });
});
