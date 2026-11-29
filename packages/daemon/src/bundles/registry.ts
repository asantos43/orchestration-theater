// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePrivateFileAtomic } from '@otheater/client/node';
import { InvalidInput, WORKFLOW_HASH_PATTERN, WORKFLOW_ID_PATTERN } from '@otheater/core';
import { BundleOriginSchema } from '@otheater/protocol';
import { z } from 'zod';
import { BUNDLE_SIGNATURE_STATES } from './sshsig.js';

/**
 * The registry of the installed bundles (N298; plans of Phase 11b P9 and 11c P5), in
 * `<data>/bundles.json` [proposta] (plain JSON, written atomically, mode 0600).
 *
 * What a section saves lives where the section keeps it (the workflows, in the library:
 * `store.workflowDefinitions`, with `source: package` and the `packageId` that is the bundle id);
 * this file is what those places do not keep: where the bundle came from (for git, the commit it
 * was pinned to), its hash, how its signature checked, which refs each section saved, whether it
 * is enabled, and the permissions the Producer approved, so that an update that asks for more asks
 * again. The file of Phase 11b (`workflow-packages.json`) is not read: there is no compatibility.
 */

export const BUNDLES_FILE_VERSION = 1;

/** The file and the staging folder of the bundles inside the data directory. */
export function bundlePaths(dataDir: string): {
  readonly file: string;
  /** Where a bundle is fetched and checked before it is saved; each install makes its own subfolder. */
  readonly staging: string;
} {
  return {
    file: join(dataDir, 'bundles.json'),
    staging: join(dataDir, 'bundles', '.staging'),
  };
}

const BundleEntrySchema = z.strictObject({
  id: z.string().regex(WORKFLOW_ID_PATTERN),
  version: z.string().min(1),
  hash: z.string().regex(WORKFLOW_HASH_PATTERN),
  origin: BundleOriginSchema,
  /** What each section saved for this version of the bundle: the refs (`id@version` for workflows). */
  sections: z.record(z.string().min(1), z.array(z.string().min(1))),
  /** Whether what the bundle brought is in use (`disable` turns it off, `enable` turns it on). */
  enabled: z.boolean(),
  signature: z.enum(BUNDLE_SIGNATURE_STATES),
  signer: z.string().min(1).nullable(),
  confirmedUnsigned: z.boolean(),
  /** What the Producer approved for this version (the keys of `permissions.ts`); an update is compared with it. */
  permissions: z.array(z.string().min(1)),
  installedAt: z.number().int().min(0),
  updatedAt: z.number().int().min(0),
});
export type InstalledBundle = z.infer<typeof BundleEntrySchema>;

const BundlesFileSchema = z.strictObject({
  version: z.literal(BUNDLES_FILE_VERSION),
  bundles: z.record(z.string(), BundleEntrySchema),
});

export class BundleRegistry {
  readonly #file: string;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  async list(): Promise<readonly InstalledBundle[]> {
    return Object.values(await this.#read()).sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<InstalledBundle | undefined> {
    return (await this.#read())[id];
  }

  /** Saves (adds or replaces) the entry of a bundle. Writes are one after the other. */
  put(entry: InstalledBundle): Promise<void> {
    const parsed = BundleEntrySchema.parse(entry);
    return this.#write((bundles) => ({ ...bundles, [parsed.id]: parsed }));
  }

  /** Forgets a bundle. Resolves without error when it is not there. */
  remove(id: string): Promise<void> {
    return this.#write((bundles) =>
      Object.fromEntries(Object.entries(bundles).filter(([key]) => key !== id)),
    );
  }

  async #read(): Promise<Record<string, InstalledBundle>> {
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
    const parsed = BundlesFileSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new InvalidInput(
        `${this.#file} is not a registry of bundles: ${issue?.path.map(String).join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
      );
    }
    return parsed.data.bundles;
  }

  #write(
    change: (bundles: Record<string, InstalledBundle>) => Record<string, InstalledBundle>,
  ): Promise<void> {
    const run = async (): Promise<void> => {
      const next = change(await this.#read());
      const file = { version: BUNDLES_FILE_VERSION, bundles: next };
      await writePrivateFileAtomic(this.#file, `${JSON.stringify(file, null, 2)}\n`);
    };
    const result = this.#chain.then(run, run);
    this.#chain = result.catch(() => undefined);
    return result;
  }
}
