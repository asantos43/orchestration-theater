// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESKTOP_PRESENCE_FILE, DesktopPresenceSchema } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FilePresenceStore, presenceOf } from './presence.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ot-presence-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const mine = presenceOf({ pid: 4242, version: '1.2.3', exe: '/opt/ot/app', startedAt: 1_000.4 });

describe('presenceOf', () => {
  it('is what the daemon reads: the schema accepts it, the start is a whole number', () => {
    expect(DesktopPresenceSchema.parse(mine)).toEqual({
      v: 1,
      pid: 4242,
      version: '1.2.3',
      exe: '/opt/ot/app',
      startedAt: 1_000,
    });
  });

  it('cuts a version that is too long and never goes below zero', () => {
    const long = presenceOf({ pid: 1, version: 'x'.repeat(100), exe: '/e', startedAt: -5 });
    expect(long.version).toHaveLength(64);
    expect(long.startedAt).toBe(0);
  });
});

describe('FilePresenceStore', () => {
  const store = new FilePresenceStore();
  const file = (): string => join(dir, DESKTOP_PRESENCE_FILE);

  it('writes the file whole, creating the folder, and leaves no temporary file', async () => {
    const nested = join(dir, 'a', 'b');
    await store.write(nested, mine);
    const text = await readFile(join(nested, DESKTOP_PRESENCE_FILE), 'utf8');
    expect(DesktopPresenceSchema.parse(JSON.parse(text))).toEqual(mine);
    expect(await readdir(nested)).toEqual([DESKTOP_PRESENCE_FILE]);
  });

  it('replaces what is there', async () => {
    await store.write(dir, mine);
    await store.write(dir, { ...mine, version: '2.0.0' });
    expect(JSON.parse(await readFile(file(), 'utf8'))).toMatchObject({ version: '2.0.0' });
  });

  it('cleans the temporary file when the rename fails', async () => {
    // A directory where the file goes: the rename cannot replace it.
    await store.write(join(dir, DESKTOP_PRESENCE_FILE, 'x'), mine);
    await expect(store.write(dir, mine)).rejects.toThrow();
    expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('removes the file when the pid in it is its own', async () => {
    await store.write(dir, mine);
    await store.remove(dir, 4242);
    expect(await readdir(dir)).toEqual([]);
  });

  it('leaves the file of another pid (another app, or a newer one)', async () => {
    await store.write(dir, mine);
    await store.remove(dir, 1);
    expect(await readdir(dir)).toEqual([DESKTOP_PRESENCE_FILE]);
  });

  it('does not touch a file it cannot read, and does not fail for a missing one', async () => {
    await expect(store.remove(dir, 4242)).resolves.toBeUndefined();
    await writeFile(file(), 'not json', 'utf8');
    await store.remove(dir, 4242);
    expect(await readFile(file(), 'utf8')).toBe('not json');
    await writeFile(file(), JSON.stringify({ pid: 4242 }), 'utf8');
    await store.remove(dir, 4242);
    expect(await readdir(dir)).toEqual([DESKTOP_PRESENCE_FILE]);
  });
});
