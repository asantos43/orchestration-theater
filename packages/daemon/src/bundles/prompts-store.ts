// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePrivateFileAtomic } from '@otheater/client/node';
import {
  InvalidInput,
  isOfficialRoleId,
  NotFound,
  ROLE_NAME_PATTERN,
  WORKFLOW_ID_PATTERN,
  type PromptLayerSource,
  type PromptSource,
} from '@otheater/core';
import { z } from 'zod';

/**
 * The prompts the bundles brought (plan of Phase 11c, P4), in `<data>/bundle-prompts.json`
 * [proposta] (plain JSON, written atomically, mode 0600). The text is copied in when the bundle is
 * installed, as the library keeps the workflows, so the prompt does not depend on the folder the
 * bundle came from. `seq` orders the bundles: the one installed last wins a role two bundles both
 * brought (it does not change when the bundle is updated).
 */

export const BUNDLE_PROMPTS_FILE_VERSION = 1;

export function bundlePromptsFile(dataDir: string): string {
  return join(dataDir, 'bundle-prompts.json');
}

const StoredPromptSchema = z.strictObject({
  /** The name in the role registry (`acme/legal`, or an official id). */
  role: z.string().regex(ROLE_NAME_PATTERN),
  /** The path of the file in the bundle. */
  path: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  text: z.string().min(1),
});
export type StoredPrompt = z.infer<typeof StoredPromptSchema>;

const StoredBundleSchema = z.strictObject({
  bundle: z.string().regex(WORKFLOW_ID_PATTERN),
  seq: z.int().min(1),
  enabled: z.boolean(),
  prompts: z.array(StoredPromptSchema),
});
export type StoredBundlePrompts = z.infer<typeof StoredBundleSchema>;

const FileSchema = z.strictObject({
  version: z.literal(BUNDLE_PROMPTS_FILE_VERSION),
  bundles: z.record(z.string(), StoredBundleSchema),
});

/** The store of the prompts of the bundles. One writer: the daemon. Writes go one after the other. */
export class BundlePromptStore {
  readonly #file: string;
  #cache: Record<string, StoredBundlePrompts> | null = null;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  async list(): Promise<readonly StoredBundlePrompts[]> {
    return Object.values(await this.#read()).sort((a, b) => a.seq - b.seq);
  }

  async get(bundle: string): Promise<StoredBundlePrompts | undefined> {
    return (await this.#read())[bundle];
  }

  /**
   * Saves the prompts of a bundle (adds or replaces them). The bundle keeps its place in the order
   * when it is already there. Resolves with what was there before, for an undo.
   */
  put(entry: Omit<StoredBundlePrompts, 'seq'>): Promise<StoredBundlePrompts | undefined> {
    return this.#write((bundles) => {
      const previous = bundles[entry.bundle];
      const seq = previous?.seq ?? Math.max(0, ...Object.values(bundles).map((one) => one.seq)) + 1;
      const next = StoredBundleSchema.parse({ ...entry, seq });
      return { bundles: { ...bundles, [entry.bundle]: next }, result: previous };
    });
  }

  /** Puts back what `put` replaced (`undefined`: the bundle was not there, so it is forgotten). */
  async restore(bundle: string, previous: StoredBundlePrompts | undefined): Promise<void> {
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
      if (entry === undefined) throw new NotFound(`the bundle ${bundle} has no prompts saved`);
      return { bundles: { ...bundles, [bundle]: { ...entry, enabled } }, result: undefined };
    });
  }

  /** Forgets a bundle. Resolves without error when it is not there. */
  async remove(bundle: string): Promise<void> {
    await this.restore(bundle, undefined);
  }

  async #read(): Promise<Record<string, StoredBundlePrompts>> {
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
        `${this.#file} is not a store of bundle prompts: ${issue?.path.map(String).join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
      );
    }
    return (this.#cache = parsed.data.bundles);
  }

  #write<T>(
    change: (bundles: Record<string, StoredBundlePrompts>) => {
      bundles: Record<string, StoredBundlePrompts>;
      result: T;
    },
  ): Promise<T> {
    const run = async (): Promise<T> => {
      const { bundles, result } = change(await this.#read());
      const file = { version: BUNDLE_PROMPTS_FILE_VERSION, bundles };
      await writePrivateFileAtomic(this.#file, `${JSON.stringify(file, null, 2)}\n`);
      this.#cache = bundles;
      return result;
    };
    const result = this.#chain.then(run, run);
    this.#chain = result.catch(() => undefined);
    return result;
  }
}

/** What decides if a stored prompt is read: the role has to be in the registry, and an official one only if allowed. */
export interface BundlePromptFilter {
  isRegistered(role: string): boolean;
  /** `prompts.bundle.official_roles` is `allow`. */
  allowOfficial(): boolean;
  /**
   * `mcp.skills: role_prompts` (Phase 11c, P13, N336): the text of a stored prompt has to still
   * match the sha256 it was approved with, the digest the install recorded. Default: no check.
   */
  verifyDigest?(): boolean;
  /** A stored prompt whose text no longer matches its digest was left out. */
  onDigestMismatch?(info: DigestMismatch): void;
}

/** What `onDigestMismatch` tells: the bundle, the role, and the two digests (sha256, hex). */
export interface DigestMismatch {
  readonly bundle: string;
  readonly role: string;
  readonly expected: string;
  readonly actual: string;
}

/** The sha256 of a prompt text as the install hashed its file (`text` is the file decoded as UTF-8). */
function digestOfText(text: string): string[] {
  // A file that started with a byte order mark lost it in the decoding: it counts for the digest.
  return [text, `\uFEFF${text}`].map((one) =>
    createHash('sha256').update(one, 'utf8').digest('hex'),
  );
}

/** The prompts of one bundle as a `PromptSource`. */
class BundlePromptSource implements PromptSource {
  readonly #texts: ReadonlyMap<string, string>;

  constructor(entry: StoredBundlePrompts, filter: BundlePromptFilter) {
    const texts = new Map<string, string>();
    const verify = filter.verifyDigest?.() === true;
    for (const prompt of entry.prompts) {
      if (!filter.isRegistered(prompt.role)) continue;
      if (isOfficialRoleId(prompt.role) && !filter.allowOfficial()) continue;
      if (verify) {
        const digests = digestOfText(prompt.text);
        if (!digests.includes(prompt.sha256)) {
          filter.onDigestMismatch?.({
            bundle: entry.bundle,
            role: prompt.role,
            expected: prompt.sha256,
            actual: digests[0] ?? '',
          });
          continue;
        }
      }
      texts.set(prompt.role, prompt.text);
    }
    this.#texts = texts;
  }

  roles(): Promise<readonly string[]> {
    return Promise.resolve([...this.#texts.keys()].sort());
  }

  get(role: string): Promise<string> {
    if (!ROLE_NAME_PATTERN.test(role)) {
      return Promise.reject(new InvalidInput(`"${role}" is not a role name`));
    }
    const text = this.#texts.get(role);
    return text === undefined
      ? Promise.reject(new NotFound(`No prompt for the role "${role}"`))
      : Promise.resolve(text);
  }
}

/**
 * The `bundle` layer: one source per bundle that is enabled, in the order of installation (the last
 * one wins). Asked on each call, so an install, an `enable` or a `disable` counts at once.
 */
export function bundlePromptLayer(
  store: BundlePromptStore,
  filter: BundlePromptFilter,
): () => Promise<readonly PromptLayerSource[]> {
  return async () =>
    (await store.list())
      .filter((entry) => entry.enabled)
      .map((entry) => ({ label: entry.bundle, source: new BundlePromptSource(entry, filter) }));
}
