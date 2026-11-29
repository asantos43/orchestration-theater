// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePrivateFileAtomic } from '@otheater/client/node';
import {
  InvalidInput,
  NotFound,
  ROLE_NAME_PATTERN,
  SCENARIO_RECORD_KINDS,
  WORKFLOW_ID_PATTERN,
} from '@otheater/core';
import { z } from 'zod';

/**
 * The documents the bundles brought (plan of Phase 11c, P10, N327 and D10), in
 * `<data>/bundle-docs.json` [proposta] (plain JSON, written atomically, mode 0600). The text is
 * copied in when the bundle is installed, as the prompts and the workflows are, so a document does
 * not depend on the folder the bundle came from. `seq` orders the bundles. `revision` is not
 * stored: it counts the writes of this process, so the index of the documents knows when to be
 * built again.
 */

export const BUNDLE_DOCS_FILE_VERSION = 1;

export function bundleDocsFile(dataDir: string): string {
  return join(dataDir, 'bundle-docs.json');
}

/** The formats of a document (D10: only text). */
export const BUNDLE_DOC_FORMATS = ['md', 'txt'] as const;
export type BundleDocFormat = (typeof BUNDLE_DOC_FORMATS)[number];

const StoredDocSchema = z.strictObject({
  /** The path of the file in the bundle. */
  path: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  format: z.enum(BUNDLE_DOC_FORMATS),
  title: z.string().min(1),
  tags: z.array(z.string().min(1)),
  /** The full names of the roles that may read it (`bundles.docs.access: declared_roles`). */
  roles: z.array(z.string().regex(ROLE_NAME_PATTERN)),
  /** The kinds of scenario that may read it; empty: every kind. */
  scenarios: z.array(z.enum(SCENARIO_RECORD_KINDS)),
  text: z.string().min(1),
});
export type StoredDoc = z.infer<typeof StoredDocSchema>;

const StoredBundleSchema = z.strictObject({
  bundle: z.string().regex(WORKFLOW_ID_PATTERN),
  seq: z.int().min(1),
  enabled: z.boolean(),
  docs: z.array(StoredDocSchema),
});
export type StoredBundleDocs = z.infer<typeof StoredBundleSchema>;

const FileSchema = z.strictObject({
  version: z.literal(BUNDLE_DOCS_FILE_VERSION),
  bundles: z.record(z.string(), StoredBundleSchema),
});

/** The store of the documents of the bundles. One writer: the daemon. Writes go one after the other. */
export class BundleDocsStore {
  readonly #file: string;
  #cache: Record<string, StoredBundleDocs> | null = null;
  #chain: Promise<unknown> = Promise.resolve();
  #revision = 0;

  constructor(file: string) {
    this.#file = file;
  }

  /** Changes with every write: what the index of the documents compares to know it is stale. */
  get revision(): number {
    return this.#revision;
  }

  async list(): Promise<readonly StoredBundleDocs[]> {
    return Object.values(await this.#read()).sort((a, b) => a.seq - b.seq);
  }

  async get(bundle: string): Promise<StoredBundleDocs | undefined> {
    return (await this.#read())[bundle];
  }

  /**
   * Saves the documents of a bundle (adds or replaces them). The bundle keeps its place in the
   * order when it is already there. Resolves with what was there before, for an undo.
   */
  put(entry: Omit<StoredBundleDocs, 'seq'>): Promise<StoredBundleDocs | undefined> {
    return this.#write((bundles) => {
      const previous = bundles[entry.bundle];
      const seq = previous?.seq ?? Math.max(0, ...Object.values(bundles).map((one) => one.seq)) + 1;
      const next = StoredBundleSchema.parse({ ...entry, seq });
      return { bundles: { ...bundles, [entry.bundle]: next }, result: previous };
    });
  }

  /** Puts back what `put` replaced (`undefined`: the bundle was not there, so it is forgotten). */
  async restore(bundle: string, previous: StoredBundleDocs | undefined): Promise<void> {
    await this.#write((bundles) => {
      const rest = Object.fromEntries(Object.entries(bundles).filter(([key]) => key !== bundle));
      return {
        bundles: previous === undefined ? rest : { ...rest, [bundle]: previous },
        result: undefined,
      };
    });
  }

  async setEnabled(bundle: string, enabled: boolean): Promise<void> {
    await this.#write((bundles) => {
      const entry = bundles[bundle];
      if (entry === undefined) throw new NotFound(`the bundle ${bundle} has no documents saved`);
      return { bundles: { ...bundles, [bundle]: { ...entry, enabled } }, result: undefined };
    });
  }

  /** Forgets a bundle. Resolves without error when it is not there. */
  async remove(bundle: string): Promise<void> {
    await this.restore(bundle, undefined);
  }

  async #read(): Promise<Record<string, StoredBundleDocs>> {
    if (this.#cache !== null) return this.#cache;
    let text: string;
    try {
      text = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return (this.#cache = {});
      throw error;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new InvalidInput(`${this.#file} is not valid JSON`, { cause: error });
    }
    const parsed = FileSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new InvalidInput(
        `${this.#file} is not a store of bundle documents: ${issue?.path.map(String).join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
      );
    }
    return (this.#cache = parsed.data.bundles);
  }

  #write<T>(
    change: (bundles: Record<string, StoredBundleDocs>) => {
      bundles: Record<string, StoredBundleDocs>;
      result: T;
    },
  ): Promise<T> {
    const run = async (): Promise<T> => {
      const { bundles, result } = change(await this.#read());
      const file = { version: BUNDLE_DOCS_FILE_VERSION, bundles };
      await writePrivateFileAtomic(this.#file, `${JSON.stringify(file, null, 2)}\n`);
      this.#cache = bundles;
      this.#revision += 1;
      return result;
    };
    const result = this.#chain.then(run, run);
    this.#chain = result.catch(() => undefined);
    return result;
  }
}
