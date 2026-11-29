// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writePrivateFileAtomic } from '@otheater/client/node';
import { InvalidInput, ScenarioSectionFileSchema, type ScenarioTemplate } from '@otheater/core';
import { z } from 'zod';
import { SOFTWARE_PROFILE_ENTRY, type ProfileEntry } from '../project/profiles.js';

/**
 * The registry of the scenario templates and of the project profiles that bundles bring (Phase
 * 11c, P8), in `<data>/scenario-templates.json` [proposta] (plain JSON, written atomically, mode
 * 0600). What the `scenarios` section of a bundle saves lives here, one entry per bundle with the
 * validated files; a name is `<bundle>/<id>`. The official `software` profile is not in the file:
 * it is code (`project/profiles.ts`) and is always the first of the profiles.
 *
 * Reading goes to the file at each call (like the registry of the bundles): the daemon keeps no
 * copy, so a section that saves and a service that reads never disagree.
 */

export const SCENARIO_CATALOG_FILE_VERSION = 1;

/** The file of the catalog inside the data directory. */
export function scenarioCatalogFile(dataDir: string): string {
  return join(dataDir, 'scenario-templates.json');
}

const CatalogBundleSchema = z.strictObject({
  /** Whether what the bundle brought is in use (`disable` of the bundle turns it off). */
  enabled: z.boolean(),
  files: z.array(ScenarioSectionFileSchema).max(1000),
});
export type CatalogBundle = z.infer<typeof CatalogBundleSchema>;

const CatalogFileSchema = z.strictObject({
  version: z.literal(SCENARIO_CATALOG_FILE_VERSION),
  bundles: z.record(z.string(), CatalogBundleSchema),
});

/** A template of the registry with the name it is found by. */
export interface TemplateEntry {
  /** `<bundle>/<id>`. */
  readonly name: string;
  readonly bundleId: string;
  readonly template: ScenarioTemplate;
}

/** The registry name of something a bundle brings. */
export function catalogName(bundleId: string, id: string): string {
  return `${bundleId}/${id}`;
}

function entriesOf(
  bundleId: string,
  bundle: CatalogBundle,
): {
  templates: TemplateEntry[];
  profiles: ProfileEntry[];
} {
  const templates: TemplateEntry[] = [];
  const profiles: ProfileEntry[] = [];
  for (const file of bundle.files) {
    const name = catalogName(bundleId, file.id);
    if (file.kind === 'scenario_template') {
      templates.push({ name, bundleId, template: file });
    } else {
      profiles.push({ name, bundleId, profile: file });
    }
  }
  return { templates, profiles };
}

export class ScenarioCatalog {
  readonly #file: string;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  /** The templates of the bundles that are enabled, sorted by name. */
  async templates(): Promise<readonly TemplateEntry[]> {
    const all: TemplateEntry[] = [];
    for (const [bundleId, bundle] of Object.entries(await this.#read())) {
      if (bundle.enabled) all.push(...entriesOf(bundleId, bundle).templates);
    }
    return all.sort((a, b) => a.name.localeCompare(b.name));
  }

  async template(name: string): Promise<TemplateEntry | undefined> {
    return (await this.templates()).find((entry) => entry.name === name);
  }

  /** The official profile first, then the ones of the enabled bundles, sorted by name. */
  async profiles(): Promise<readonly ProfileEntry[]> {
    const all: ProfileEntry[] = [];
    for (const [bundleId, bundle] of Object.entries(await this.#read())) {
      if (bundle.enabled) all.push(...entriesOf(bundleId, bundle).profiles);
    }
    return [SOFTWARE_PROFILE_ENTRY, ...all.sort((a, b) => a.name.localeCompare(b.name))];
  }

  async profile(name: string): Promise<ProfileEntry | undefined> {
    return (await this.profiles()).find((entry) => entry.name === name);
  }

  /** What a bundle saved here (enabled or not), or `undefined`. */
  async bundle(bundleId: string): Promise<CatalogBundle | undefined> {
    return (await this.#read())[bundleId];
  }

  /** Saves (adds or replaces) what a bundle brings. Writes are one after the other. */
  putBundle(bundleId: string, bundle: CatalogBundle): Promise<void> {
    const parsed = CatalogBundleSchema.parse(bundle);
    return this.#write((bundles) => ({ ...bundles, [bundleId]: parsed }));
  }

  /** Forgets a bundle. Resolves without error when it is not there. */
  removeBundle(bundleId: string): Promise<void> {
    return this.#write((bundles) =>
      Object.fromEntries(Object.entries(bundles).filter(([key]) => key !== bundleId)),
    );
  }

  /** Turns what a bundle brought on or off. A bundle that is not here is left alone. */
  setEnabled(bundleId: string, enabled: boolean): Promise<void> {
    return this.#write((bundles) => {
      const bundle = bundles[bundleId];
      return bundle === undefined ? bundles : { ...bundles, [bundleId]: { ...bundle, enabled } };
    });
  }

  async #read(): Promise<Record<string, CatalogBundle>> {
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
    const parsed = CatalogFileSchema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new InvalidInput(
        `${this.#file} is not a registry of scenario templates: ${issue?.path.map(String).join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
      );
    }
    return parsed.data.bundles;
  }

  #write(
    change: (bundles: Record<string, CatalogBundle>) => Record<string, CatalogBundle>,
  ): Promise<void> {
    const run = async (): Promise<void> => {
      const next = change(await this.#read());
      const file = { version: SCENARIO_CATALOG_FILE_VERSION, bundles: next };
      await writePrivateFileAtomic(this.#file, `${JSON.stringify(file, null, 2)}\n`);
    };
    const result = this.#chain.then(run, run);
    this.#chain = result.catch(() => undefined);
    return result;
  }
}
