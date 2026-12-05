// SPDX-License-Identifier: MPL-2.0
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DeviceNameSchema, type Device } from '@otheater/protocol';
import { z } from 'zod';
import type { Logger } from '../../logger.js';
import { generateApiToken, writePrivateFile } from '../files.js';

/**
 * The paired devices (Phase 12, P18a, N398). The token of a device is 32 random bytes (the same make
 * as the owner token), shown once at the pairing and kept here only as its SHA-256: `api-devices.json`
 * (mode 0600) holds the hash, the name and the dates, never the token. Looking a token up is a hash
 * and a table read, so no comparison of a secret with an attacker's guess is made byte by byte (the
 * guess is hashed first, and a hash tells nothing about the token it came from).
 */

const STORED_VERSION = 1;

const StoredDeviceSchema = z.strictObject({
  id: z.string().min(1).max(64),
  name: DeviceNameSchema,
  /** SHA-256 of the token, lower-case hex. */
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.int().min(0),
  lastSeenAt: z.int().min(0).nullable(),
  /**
   * The browser extension's device only (P21b, N439): the key of the daemon's challenge, 32 random
   * bytes in hex, and the id of the extension (`Origin`) that paired. The key is kept in clear: an
   * HMAC needs the key itself, so a hash is no use. It lives only in this file (mode 0600), never in
   * a list, an event or a log, and it goes to the extension once, in the answer of the pairing.
   */
  key: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  originId: z
    .string()
    .regex(/^[a-z0-9]{1,64}$/)
    .optional(),
  /**
   * Where the idle time of a device that was never used starts (P21c, A7, N439): the pairing for a
   * new device; the first read of the file for one paired before this field existed, so no device is
   * removed for a time it was not counted. Once the device is used, `lastSeenAt` takes over.
   */
  idleFrom: z.int().min(0).optional(),
});
type StoredDevice = z.infer<typeof StoredDeviceSchema>;

const StoredFileSchema = z.strictObject({
  version: z.literal(STORED_VERSION),
  devices: z.array(StoredDeviceSchema),
});

/** What a device keeps besides its token, for the extension's challenge and its `Origin` (P21b). */
export interface DeviceExtras {
  readonly key?: string;
  readonly originId?: string;
}

/** What the guard keeps of an authenticated device: its id, and what ends when it is revoked. */
export interface DeviceSession {
  readonly id: string;
  /** Aborts, with the reason `revoked`, when the device is revoked. */
  readonly signal: AbortSignal;
}

export interface DeviceStoreOptions {
  readonly file: string;
  readonly now: () => number;
  readonly logger: Logger;
  /** How often `lastSeenAt` is written to the file, in ms. Default one minute. */
  readonly saveEveryMs?: number;
  /**
   * `api.remote_device_idle_expiry` (P21c, A7): a device whose token was not used for this long is
   * refused and removed. `null` or left out: a device stays until the owner revokes it.
   */
  readonly idleExpiryMs?: number | null;
  /** Called for each device removed for being idle, with how many are left; it must not throw. */
  readonly onIdleExpired?: (expired: {
    readonly deviceId: string;
    readonly devices: number;
  }) => void;
}

const DEFAULT_SAVE_EVERY_MS = 60_000;

/** The sweep of idle devices runs at most this often (it is a scan of a table of a few entries). */
const IDLE_SWEEP_EVERY_MS = 60_000;

function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class DeviceStore {
  readonly #options: DeviceStoreOptions;
  /** By hash of the token: the lookup of the guard. */
  readonly #byHash = new Map<string, StoredDevice>();
  readonly #byId = new Map<string, StoredDevice>();
  readonly #controllers = new Map<string, AbortController>();
  #lastSavedAt = 0;
  #lastSweepAt = 0;
  #dirty = false;
  #saving: Promise<void> = Promise.resolve();

  private constructor(options: DeviceStoreOptions) {
    this.#options = options;
  }

  /**
   * Opens the store. A file that is missing is an empty list. [proposta] A file that cannot be read or
   * is not what it should be is also an empty list, and the daemon says so (a warning): no device is
   * let in by a file nobody can trust, the safe side. The devices are then paired again.
   */
  static async open(options: DeviceStoreOptions): Promise<DeviceStore> {
    const store = new DeviceStore(options);
    let text: string | undefined;
    try {
      text = await readFile(options.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        options.logger.warn(
          { err: error },
          'api-devices.json could not be read; no device is paired',
        );
      }
    }
    if (text !== undefined) {
      try {
        const parsed = StoredFileSchema.parse(JSON.parse(text));
        for (const device of parsed.devices) store.#add(device);
      } catch {
        options.logger.warn('api-devices.json is not valid; no device is paired');
      }
    }
    store.#lastSavedAt = options.now();
    store.#migrateIdle();
    store.#sweepIdle(true);
    return store;
  }

  /**
   * A device paired before `idleFrom` existed and never used starts counting its idle time now, at the
   * first read (A7: no loss by migration). Saved with the next write, or at once if it is the only change.
   */
  #migrateIdle(): void {
    const at = this.#options.now();
    let changed = false;
    for (const device of this.#byId.values()) {
      if (device.lastSeenAt === null && device.idleFrom === undefined) {
        device.idleFrom = at;
        changed = true;
      }
    }
    if (changed) {
      this.#dirty = true;
      this.#saveInBackground();
    }
  }

  /** When a device was last in use: its last request, or where its idle time started. */
  #lastUseOf(device: StoredDevice): number {
    return device.lastSeenAt ?? device.idleFrom ?? device.createdAt;
  }

  #isIdle(device: StoredDevice, at: number): boolean {
    const limit = this.#options.idleExpiryMs;
    return limit !== undefined && limit !== null && at - this.#lastUseOf(device) >= limit;
  }

  /** Removes the device for being idle: the token dies, what it had open closes, the owner is told. */
  #expire(device: StoredDevice): void {
    this.#remove(device);
    this.#saveInBackground();
    try {
      this.#options.onIdleExpired?.({ deviceId: device.id, devices: this.#byId.size });
    } catch (error) {
      this.#options.logger.warn({ err: error }, 'the idle expiry of a device could not be told');
    }
  }

  /** Removes every idle device. Rate-limited to once a minute unless `force`. */
  #sweepIdle(force = false): void {
    const limit = this.#options.idleExpiryMs;
    if (limit === undefined || limit === null) return;
    const at = this.#options.now();
    if (!force && at - this.#lastSweepAt < IDLE_SWEEP_EVERY_MS) return;
    this.#lastSweepAt = at;
    for (const device of [...this.#byId.values()]) {
      if (this.#isIdle(device, at)) this.#expire(device);
    }
  }

  #add(device: StoredDevice): void {
    this.#byHash.set(device.hash, device);
    this.#byId.set(device.id, device);
    this.#controllers.set(device.id, new AbortController());
  }

  get size(): number {
    this.#sweepIdle();
    return this.#byId.size;
  }

  /** The devices as the list route tells them: never the hash, never the token. */
  list(): Device[] {
    this.#sweepIdle();
    return [...this.#byId.values()]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(({ id, name, createdAt, lastSeenAt }) => ({ id, name, createdAt, lastSeenAt }));
  }

  /**
   * Pairs a new device: its token is returned here, once, and never again. `extras` (the extension's
   * challenge key and its id) are kept with the device and read back with {@link extrasOf}.
   */
  async add(
    name: string,
    extras: DeviceExtras = {},
  ): Promise<{ id: string; token: string; devices: number }> {
    this.#sweepIdle();
    const token = generateApiToken();
    const createdAt = this.#options.now();
    const device: StoredDevice = {
      id: randomUUID(),
      name,
      hash: hashOf(token),
      createdAt,
      lastSeenAt: null,
      idleFrom: createdAt,
      ...(extras.key === undefined ? {} : { key: extras.key }),
      ...(extras.originId === undefined ? {} : { originId: extras.originId }),
    };
    this.#add(device);
    try {
      await this.#save();
    } catch (error) {
      // Not kept on the disk: it would be gone at the next start, so it is not paired at all.
      this.#remove(device);
      throw error;
    }
    return { id: device.id, token, devices: this.size };
  }

  /** What a device keeps besides its token (the key and the id of an extension), or `undefined`. */
  extrasOf(id: string): DeviceExtras | undefined {
    const device = this.#byId.get(id);
    if (device === undefined) return undefined;
    return {
      ...(device.key === undefined ? {} : { key: device.key }),
      ...(device.originId === undefined ? {} : { originId: device.originId }),
    };
  }

  /** The device a token belongs to, or `undefined`. A hit is the last time the device was seen. */
  authenticate(token: string): DeviceSession | undefined {
    const device = this.#byHash.get(hashOf(token));
    const controller = device === undefined ? undefined : this.#controllers.get(device.id);
    if (device === undefined || controller === undefined) return undefined;
    const at = this.#options.now();
    // A token that sat idle past the limit is refused and the device is gone (P21c, A7).
    if (this.#isIdle(device, at)) {
      this.#expire(device);
      return undefined;
    }
    this.#sweepIdle();
    device.lastSeenAt = at;
    this.#dirty = true;
    if (at - this.#lastSavedAt >= (this.#options.saveEveryMs ?? DEFAULT_SAVE_EVERY_MS)) {
      this.#saveInBackground();
    }
    return { id: device.id, signal: controller.signal };
  }

  /**
   * Revokes a device: its token stops working at once and what it has open (an event stream, a socket)
   * is closed. `false` when no such device. The file is written after, and a failure to write it is
   * thrown to the caller (the token is already dead in memory).
   */
  async revoke(id: string): Promise<boolean> {
    const device = this.#byId.get(id);
    if (device === undefined) return false;
    this.#remove(device);
    await this.#save();
    return true;
  }

  #remove(device: StoredDevice): void {
    this.#byHash.delete(device.hash);
    this.#byId.delete(device.id);
    const controller = this.#controllers.get(device.id);
    this.#controllers.delete(device.id);
    controller?.abort('revoked');
  }

  /** Writes the file, one write at a time. */
  #save(): Promise<void> {
    const run = this.#saving.then(async () => {
      const body = {
        version: STORED_VERSION,
        devices: [...this.#byId.values()].sort((a, b) => a.createdAt - b.createdAt),
      };
      await writePrivateFile(this.#options.file, `${JSON.stringify(body)}\n`);
      this.#lastSavedAt = this.#options.now();
      this.#dirty = false;
    });
    this.#saving = run.catch(() => undefined);
    return run;
  }

  #saveInBackground(): void {
    this.#save().catch((error: unknown) => {
      this.#options.logger.warn({ err: error }, 'api-devices.json could not be written');
    });
  }

  /** Writes what changed since the last write (the dates of last use); at stop. Never throws. */
  async flush(): Promise<void> {
    if (!this.#dirty) {
      await this.#saving;
      return;
    }
    await this.#save().catch((error: unknown) => {
      this.#options.logger.warn({ err: error }, 'api-devices.json could not be written');
    });
  }
}
