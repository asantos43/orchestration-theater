// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePrivateFileAtomic } from '@otheater/client/node';
import { InvalidInput, WORKFLOW_ID_PATTERN } from '@otheater/core';
import { z } from 'zod';
import { PRESET_ID_PATTERN } from '../config-layers-keys.js';

/**
 * What the `presets` section of the bundles saved (Phase 11c, P11), in `<data>/bundle-presets.json`
 * [proposta] (plain JSON, written atomically, mode 0600). The registry of the bundles
 * (`bundles.json`) only keeps the refs of what a section saved, so the config fragments live here.
 * The file is the `bundle` layer of the configuration: `config-layers.ts` reads it and puts the
 * fragments of the enabled bundles between the edition and the `config.yaml`. The `config.yaml` is
 * never touched by it: removing a bundle drops its entry here and the fragments leave the
 * effective configuration at the next assembly.
 *
 * `enabled` is kept here (and not read from `bundles.json`) because the installer calls the
 * section hooks before it records the new state of the bundle.
 */

export const PRESET_STORE_VERSION = 1;

/** The file of the presets inside the data directory. */
export function presetStorePath(dataDir: string): string {
  return join(dataDir, 'bundle-presets.json');
}

const StoredPresetSchema = z.strictObject({
  /** The sha256 of the file in the bundle (what the manifest signed). */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** The fragment, as parsed from the YAML of the bundle. */
  config: z.record(z.string(), z.unknown()),
});
export type StoredPreset = z.infer<typeof StoredPresetSchema>;

const StoredBundleSchema = z.strictObject({
  version: z.string().min(1),
  enabled: z.boolean(),
  presets: z.record(z.string().regex(PRESET_ID_PATTERN), StoredPresetSchema),
});
export type StoredBundlePresets = z.infer<typeof StoredBundleSchema>;

const StoreFileSchema = z.strictObject({
  version: z.literal(PRESET_STORE_VERSION),
  bundles: z.record(z.string().regex(WORKFLOW_ID_PATTERN), StoredBundleSchema),
});

export class PresetStore {
  readonly #file: string;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  /** Every bundle that brought presets, by id. A missing file is an empty store. */
  read(): Promise<Readonly<Record<string, StoredBundlePresets>>> {
    return this.#read();
  }

  async get(bundleId: string): Promise<StoredBundlePresets | undefined> {
    return (await this.#read())[bundleId];
  }

  /** Saves (adds or replaces) the presets of a bundle. Writes are one after the other. */
  async put(bundleId: string, entry: StoredBundlePresets): Promise<void> {
    const parsed = StoredBundleSchema.parse(entry);
    await this.#write((bundles) => ({ ...bundles, [bundleId]: parsed }));
  }

  /** Turns the presets of a bundle on or off. Does nothing when the bundle has none. */
  setEnabled(bundleId: string, enabled: boolean): Promise<void> {
    return this.#write((bundles) => {
      const entry = bundles[bundleId];
      return entry === undefined ? bundles : { ...bundles, [bundleId]: { ...entry, enabled } };
    });
  }

  /** Forgets the presets of a bundle (also when it has none). */
  remove(bundleId: string): Promise<void> {
    return this.#write((bundles) =>
      Object.fromEntries(Object.entries(bundles).filter(([key]) => key !== bundleId)),
    );
  }

  async #read(): Promise<Record<string, StoredBundlePresets>> {
    let text: string;
    try {
      text = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new InvalidInput(`${this.#file} is not valid JSON`, { cause: error });
    }
    const parsed = StoreFileSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new InvalidInput(
        `${this.#file} is not a store of presets: ${issue?.path.map(String).join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
      );
    }
    return parsed.data.bundles;
  }

  #write(
    change: (bundles: Record<string, StoredBundlePresets>) => Record<string, StoredBundlePresets>,
  ): Promise<void> {
    const run = async (): Promise<void> => {
      const next = change(await this.#read());
      const file = { version: PRESET_STORE_VERSION, bundles: next };
      await writePrivateFileAtomic(this.#file, `${JSON.stringify(file, null, 2)}\n`);
    };
    const result = this.#chain.then(run, run);
    this.#chain = result.catch(() => undefined);
    return result;
  }
}
