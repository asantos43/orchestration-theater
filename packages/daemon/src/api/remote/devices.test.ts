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

  describe('idle expiry (P21c, A7)', () => {
    const DAY = 86_400_000;
    const expired: { deviceId: string; devices: number }[] = [];
    const openWith = (idleExpiryMs: number | null | undefined) =>
      DeviceStore.open({
        file,
        now: () => clock.at,
        logger: createSilentLogger(),
        saveEveryMs: 1,
        ...(idleExpiryMs === undefined ? {} : { idleExpiryMs }),
        onIdleExpired: (event) => expired.push(event),
      });

    beforeEach(() => {
      expired.length = 0;
      clock.at = 1_000;
    });

    it('refuses a token idle past the limit, removes the device and tells it once', async () => {
      const store = await openWith(90 * DAY);
      const added = await store.add('Phone');
      const session = store.authenticate(added.token);
      clock.at = 1_000 + 90 * DAY - 1;
      expect(store.authenticate(added.token)?.id).toBe(added.id);
      // Used just now: the idle time starts over from the last use.
      clock.at += 90 * DAY - 1;
      expect(store.authenticate(added.token)?.id).toBe(added.id);
      expect(expired).toEqual([]);
      clock.at += 90 * DAY;
      expect(store.authenticate(added.token)).toBeUndefined();
      expect(expired).toEqual([{ deviceId: added.id, devices: 0 }]);
      expect(session?.signal.aborted).toBe(true);
      expect(store.authenticate(added.token)).toBeUndefined();
      expect(expired).toHaveLength(1);
      await store.flush();
      expect((await openWith(90 * DAY)).size).toBe(0);
    });

    it('counts a device that was never used from its pairing', async () => {
      const store = await openWith(10 * DAY);
      const added = await store.add('Phone');
      clock.at = 1_000 + 10 * DAY;
      expect(store.authenticate(added.token)).toBeUndefined();
      expect(expired).toEqual([{ deviceId: added.id, devices: 0 }]);
    });

    it('sweeps the idle ones on list, size and add, once a minute, and keeps the used ones', async () => {
      const store = await openWith(10 * DAY);
      const idle = await store.add('Idle');
      const busy = await store.add('Busy');
      clock.at += 9 * DAY;
      expect(store.authenticate(busy.token)?.id).toBe(busy.id);
      clock.at += 2 * DAY;
      expect(store.list().map((device) => device.id)).toEqual([busy.id]);
      expect(expired).toEqual([{ deviceId: idle.id, devices: 1 }]);
      expect(store.size).toBe(1);
      clock.at += 10 * DAY;
      const fresh = await store.add('Fresh');
      expect(fresh.devices).toBe(1);
      expect(expired.map((event) => event.deviceId)).toEqual([idle.id, busy.id]);
    });

    it('has no limit when the key is off, or left out', async () => {
      for (const limit of [null, undefined]) {
        const store = await openWith(limit);
        const added = await store.add('Phone');
        clock.at += 3650 * DAY;
        expect(store.authenticate(added.token)?.id).toBe(added.id);
        expect(expired).toEqual([]);
        await store.revoke(added.id);
      }
    });

    it('starts a device paired before the field existed counting from the first read', async () => {
      const hash = 'ab'.repeat(32);
      const legacy = { id: 'old', name: 'Old', hash, createdAt: 1, lastSeenAt: null };
      await writeFile(file, JSON.stringify({ version: 1, devices: [legacy] }));
      clock.at = 400 * DAY;
      const store = await openWith(90 * DAY);
      // Paired 400 days ago and never used, yet it is still there: it counts from now.
      expect(store.size).toBe(1);
      expect(expired).toEqual([]);
      await store.flush();
      const saved = JSON.parse(await readFile(file, 'utf8')) as {
        devices: { idleFrom?: number }[];
      };
      expect(saved.devices[0]?.idleFrom).toBe(400 * DAY);
      clock.at += 91 * DAY;
      expect(store.size).toBe(0);
      expect(expired).toEqual([{ deviceId: 'old', devices: 0 }]);
    });

    it('removes at open a device whose last use is past the limit', async () => {
      const store = await openWith(undefined);
      const added = await store.add('Phone');
      clock.at += 1;
      store.authenticate(added.token);
      await store.flush();
      clock.at += 100 * DAY;
      expect((await openWith(90 * DAY)).size).toBe(0);
      expect(expired).toEqual([{ deviceId: added.id, devices: 0 }]);
    });
  });
});
