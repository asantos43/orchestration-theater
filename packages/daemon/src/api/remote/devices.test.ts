// SPDX-License-Identifier: MPL-2.0
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSilentLogger } from '../../logger.js';
import { makeTempDataDir } from '../../test-helpers.js';
import { DeviceStore } from './devices.js';

describe('DeviceStore', () => {
  let dir: string;
  let dispose: () => Promise<void>;
  let file: string;
  const clock = { at: 5_000 };

  beforeEach(async () => {
    const tmp = await makeTempDataDir();
    dir = tmp.dir;
    dispose = tmp.dispose;
    file = join(dir, 'api-devices.json');
    clock.at = 5_000;
  });
  afterEach(async () => {
    await dispose();
  });

  const open = () => DeviceStore.open({ file, now: () => clock.at, logger: createSilentLogger() });

  it('starts empty when there is no file', async () => {
    const store = await open();
    expect(store.size).toBe(0);
    expect(store.list()).toEqual([]);
  });

  it('adds a device: the token comes back once and the file holds only its hash', async () => {
    const store = await open();
    const added = await store.add('Phone');
    expect(added.devices).toBe(1);
    expect(added.token).toMatch(/^[\w-]{40,}$/);
    const text = await readFile(file, 'utf8');
    expect(text).not.toContain(added.token);
    expect(text).toMatch(/[0-9a-f]{64}/);
    if (process.platform !== 'win32') {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
    expect(store.list()).toEqual([
      { id: added.id, name: 'Phone', createdAt: 5_000, lastSeenAt: null },
    ]);
    expect(JSON.stringify(store.list())).not.toContain(added.token);
  });

  it('authenticates by token and records the last use', async () => {
    const store = await open();
    const added = await store.add('Phone');
    expect(store.authenticate('0'.repeat(64))).toBeUndefined();
    clock.at = 9_000;
    expect(store.authenticate(added.token)?.id).toBe(added.id);
    expect(store.list()[0]?.lastSeenAt).toBe(9_000);
  });

  it('keeps the devices across a restart, and flush writes the last use', async () => {
    const store = await open();
    const added = await store.add('Phone');
    clock.at = 7_000;
    store.authenticate(added.token);
    await store.flush();
    const again = await open();
    expect(again.size).toBe(1);
    expect(again.authenticate(added.token)?.id).toBe(added.id);
    expect(again.list()[0]?.lastSeenAt).toBe(7_000);
  });

  it('revoke kills the token at once, aborts the signal with the reason and writes the file', async () => {
    const store = await open();
    const added = await store.add('Phone');
    const session = store.authenticate(added.token);
    expect(session?.signal.aborted).toBe(false);
    expect(await store.revoke(added.id)).toBe(true);
    expect(session?.signal.aborted).toBe(true);
    expect(session?.signal.reason).toBe('revoked');
    expect(store.authenticate(added.token)).toBeUndefined();
    expect(await store.revoke(added.id)).toBe(false);
    expect((await open()).size).toBe(0);
  });

  it('a file that is not valid is an empty list, not a way in', async () => {
    await writeFile(file, '{"version":1,"devices":[{"id":"x"}]}');
    expect((await open()).size).toBe(0);
    await writeFile(file, 'not json');
    expect((await open()).size).toBe(0);
  });

  it('lists the devices in the order they were paired', async () => {
    const store = await open();
    clock.at = 1;
    const first = await store.add('A');
    clock.at = 2;
    const second = await store.add('B');
    expect(store.list().map((device) => device.id)).toEqual([first.id, second.id]);
  });

  it('keeps the extras of a device (challenge key, id of the origin) in the file, out of the list', async () => {
    const store = await open();
    const key = 'ab'.repeat(32);
    const added = await store.add('Opera', { key, originId: 'abcdefgh' });
    const plain = await store.add('Phone');
    expect(store.extrasOf(added.id)).toEqual({ key, originId: 'abcdefgh' });
    expect(store.extrasOf(plain.id)).toEqual({});
    expect(store.extrasOf('nope')).toBeUndefined();
    expect(JSON.stringify(store.list())).not.toContain(key);
    expect(await readFile(file, 'utf8')).not.toContain(added.token);
    // Across a restart.
    expect((await open()).extrasOf(added.id)).toEqual({ key, originId: 'abcdefgh' });
  });
});
