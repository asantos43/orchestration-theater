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
}

const DEFAULT_SAVE_EVERY_MS = 60_000;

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
    return store;
  }

  #add(device: StoredDevice): void {
    this.#byHash.set(device.hash, device);
    this.#byId.set(device.id, device);
    this.#controllers.set(device.id, new AbortController());
  }

  get size(): number {
    return this.#byId.size;
  }

  /** The devices as the list route tells them: never the hash, never the token. */
  list(): Device[] {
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
    const token = generateApiToken();
    const device: StoredDevice = {
      id: randomUUID(),
      name,
      hash: hashOf(token),
      createdAt: this.#options.now(),
      lastSeenAt: null,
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
