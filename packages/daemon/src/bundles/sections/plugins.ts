// SPDX-License-Identifier: MPL-2.0
import { Conflict, InvalidInput, type EventLog } from '@otheater/core';
import { z } from 'zod';
import type { PluginInstaller, PlacedPlugin, StagedPlugin } from '../../plugins/install.js';
import type { PluginRegistry } from '../../plugins/registry.js';
import { parseOrigin } from '../../plugins/sources.js';
import { writeSituation, type SituationErrorLog } from '../../situations.js';
import type { BundlesSettings } from '../config.js';
import { BundleConflict, BundleRejection } from '../errors.js';
import {
  BUNDLE_MANIFEST_FILE,
  BundleFileEntrySchema,
  describeIssue,
  type BundleFileEntry,
} from '../manifest.js';
import { describePluginPermissions } from '../permissions.js';
import type {
  BundleItem,
  BundleSection,
  CommittedSection,
  InstalledSectionContext,
  LoadedBundleFile,
  PrepareContext,
  PreparedSection,
  SavedItem,
} from '../sections.js';

/**
 * The `plugins` section of a bundle (plan of Phase 11c, P6, D2): the plugins of Phase 9 (N234 to
 * N243) installed by the bundle. In `bundle.yaml`:
 *
 * ```yaml
 * plugins:
 *   - path: plugins/notes/plugin.yaml            # embedded: the files of the folder, each with its sha256
 *     sha256: "..."
 *   - path: plugins/notes/dist/server.js
 *     sha256: "..."
 *   - ref: "git:https://example.org/p.git#<commit, 40 hex>"   # cited
 *   - ref: "npm:@scope/other@1.2.3"                           # cited
 * ```
 *
 * The plan fixes: an embedded plugin is a folder of the bundle (so its files are covered by the
 * hashes of the manifest, and by the one signature); a cited one is `git:<url>#<commit>` or
 * `npm:<name>@<exact version>` (`bundles.plugins.references`: `pinned`, or `off` for only embedded);
 * a ref that is not a commit or an exact version is refused; the one approval of the bundle records
 * the hash of the manifest of each plugin in `plugins.json`, as `enable` does in Phase 9, and a
 * hash that changes later turns the plugin off (`bundle.plugin.hash_changed`); the activation is
 * per project and per scenario (`bundles.plugins.enable`).
 *
 * The rules that are not in the plan are [proposta]:
 * - the shape of the manifest above: an embedded plugin is every file under `plugins/<dir>/`, with
 *   `plugin.yaml` at `plugins/<dir>/plugin.yaml`; a cited one is an entry with only `ref`;
 * - what is fetched is the same as in Phase 9 (`PluginInstaller`: `git` with no hooks, `npm` with
 *   `--ignore-scripts`, `plugins.install.sources` still decides which origins are allowed) and a
 *   cited git commit must be the full hash (40 or 64 hexadecimal digits) and be what the clone
 *   resolves to; a branch, a tag or a short hash is refused;
 * - the files are fetched to staging in `prepare` (so the preview shows what each plugin asks for,
 *   from its validated manifest) and put in place in `commit`; a preview or a refusal deletes them;
 * - a plugin id that is already installed by `ot plugin install` or by another bundle is a conflict;
 *   the same bundle installing it again is an update;
 * - `bundles.plugins.enable`: `ask` (default) leaves the plugins off, to be turned on per scenario
 *   with `ot plugin enable` (what they ask for is in the preview of the bundle and in `ot plugin
 *   show`); `on_install` turns them on in every scenario that exists when the bundle is installed,
 *   approving the hash of the manifest that the bundle approval showed;
 * - `enable` and `disable` of the bundle: `disable` turns the plugins off in every scenario;
 *   `enable` does what `bundles.plugins.enable` says (`ask`: nothing, the Producer turns them on).
 */

export const PLUGINS_SECTION = 'plugins';

const CitedEntrySchema = z.strictObject({
  ref: z.string().min(1).max(2048),
});

const PluginsValueSchema = z.array(z.union([BundleFileEntrySchema, CitedEntrySchema])).min(1);

/** Full commit hashes of git (SHA-1 and SHA-256 repositories). */
const FULL_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A plugin the manifest cites, already read. */
interface CitedPlugin {
  /** The ref as written. */
  readonly text: string;
  readonly source: 'git' | 'npm';
  /** The commit a git ref names (lowercase, 40 or 64 digits). */
  readonly commit: string | undefined;
}

interface ReadValue {
  /** The files of the embedded plugins. */
  readonly files: readonly BundleFileEntry[];
  readonly cited: readonly CitedPlugin[];
}

export interface PluginsSectionDeps {
  readonly registry: Pick<PluginRegistry, 'get' | 'enable' | 'disable'>;
  readonly installer: Pick<PluginInstaller, 'stageCited' | 'stageEmbedded' | 'remove'>;
  /** The projects (scenarios) a plugin may be turned on in: what `on_install` turns it on in. */
  readonly projects: () => Promise<readonly string[]>;
  /** `bundles.plugins`, read when `enable` is asked for an installed bundle. */
  readonly settings: () => BundlesSettings['plugins'];
  readonly events: Pick<EventLog, 'append'>;
  /** Where a rollback that could not finish is told. */
  readonly logger: SituationErrorLog;
}

interface PreparedPlugin {
  readonly staged: StagedPlugin;
  /** Where it is in the bundle (`plugins/<dir>`) or the ref that cites it. */
  readonly path: string;
  readonly cited: CitedPlugin | undefined;
}

/** `id@version` of a plugin the section saved. */
export function pluginRef(plugin: { readonly id: string; readonly version: string }): string {
  return `${plugin.id}@${plugin.version}`;
}

function idOfRef(ref: string): string {
  return ref.slice(0, ref.lastIndexOf('@'));
}

/**
 * Reads `git:<url>#<commit>` or `npm:<name>@<version>` of a manifest. Throws `BundleRejection`
 * (`section_invalid`) when the ref is anything else: a branch, a tag, a short hash, a range, a
 * folder.
 */
function readCited(ref: string, path: string): CitedPlugin {
  if (!ref.startsWith('git:') && !ref.startsWith('npm:')) {
    throw new BundleRejection(
      'section_invalid',
      path,
      `${path}: ${ref} is not git:<url>#<commit> or npm:<name>@<version>`,
    );
  }
  let spec;
  try {
    spec = parseOrigin(ref, '/');
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    throw new BundleRejection('section_invalid', path, `${path}: ${error.message}`, {
      cause: error,
    });
  }
  if (spec.source === 'git') {
    if (spec.ref === undefined || !FULL_COMMIT.test(spec.ref)) {
      throw new BundleRejection(
        'section_invalid',
        path,
        `${path}: ${ref} must end in the full commit (git:<url>#<40 hexadecimal digits>): a branch, a tag or a short hash can move or be ambiguous`,
      );
    }
    return { text: ref, source: 'git', commit: spec.ref };
  }
  if (spec.source !== 'npm') {
    throw new BundleRejection('section_invalid', path, `${path}: ${ref} is not a git or npm ref`);
  }
  // `parseOrigin` already refused a range, a tag and an empty version.
  return { text: ref, source: 'npm', commit: undefined };
}

/** Reads what the manifest says under `plugins`: the files and the cited plugins, all checked. */
function readValue(value: unknown, settings: BundlesSettings): ReadValue {
  const path = `${BUNDLE_MANIFEST_FILE}: ${PLUGINS_SECTION}`;
  const result = PluginsValueSchema.safeParse(value);
  if (!result.success) {
    const shown = result.error.issues.slice(0, 5).map(describeIssue).join('; ');
    throw new BundleRejection(
      'section_invalid',
      path,
      `${path} is not a list of plugin files and refs: ${shown}`,
    );
  }
  const files: BundleFileEntry[] = [];
  const cited: CitedPlugin[] = [];
  for (const entry of result.data) {
    if ('ref' in entry) {
      if (settings.plugins.references === 'off') {
        throw new BundleRejection(
          'section_invalid',
          path,
          `${path} cites ${entry.ref}, and bundles.plugins.references is off: only plugins embedded in the bundle are accepted`,
        );
      }
      if (cited.some((other) => other.text === entry.ref)) {
        throw new BundleRejection('section_invalid', path, `${path}: ${entry.ref} is listed twice`);
      }
      cited.push(readCited(entry.ref, path));
      continue;
    }
    const segments = entry.path.split('/');
    if (segments[0] !== 'plugins' || segments.length < 3) {
      throw new BundleRejection(
        'section_invalid',
        entry.path,
        `${entry.path}: a file of an embedded plugin is plugins/<folder>/<file>`,
      );
    }
    files.push(entry);
  }
  return { files, cited };
}

function sourceOf(plugin: PreparedPlugin): 'embedded' | 'git' | 'npm' {
  const kind = plugin.staged.origin.kind;
  return kind === 'bundle' ? 'embedded' : kind === 'git' ? 'git' : 'npm';
}

export function createPluginsSection(deps: PluginsSectionDeps): BundleSection {
  const { registry, installer, logger } = deps;

  const attempt = async (what: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        `a bundle install was not fully undone: ${what}`,
      );
    }
  };

  /** The errors of the installer, as the refusals of a bundle that say which plugin they are about. */
  const staging = async (path: string, run: () => Promise<StagedPlugin>): Promise<StagedPlugin> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof BundleRejection || error instanceof BundleConflict) throw error;
      if (error instanceof Conflict)
        throw new BundleConflict(path, error.message, { cause: error });
      if (error instanceof InvalidInput) {
        throw new BundleRejection('section_invalid', path, `${path}: ${error.message}`, {
          cause: error,
        });
      }
      throw error;
    }
  };

  const states = (prepared: readonly PreparedPlugin[]): SavedItem[] =>
    prepared.map(({ staged }) => ({
      ref: pluginRef(staged),
      active: registry.get(staged.id)?.projects.some((entry) => entry.state === 'active') ?? false,
    }));

  const commit = async (
    prepared: readonly PreparedPlugin[],
    bundleId: string,
    enable: BundlesSettings['plugins']['enable'],
  ): Promise<CommittedSection> => {
    const placed: { readonly plugin: PreparedPlugin; readonly done: PlacedPlugin }[] = [];
    /** The projects each plugin was turned on in by this install. */
    const enabled: { readonly id: string; readonly project: string }[] = [];
    const undo = async (): Promise<void> => {
      for (const { id, project } of [...enabled].reverse()) {
        await attempt(`turn off ${id} in ${project}`, async () => {
          if (registry.get(id) !== undefined) await registry.disable(id, project);
        });
      }
      for (const { plugin, done } of [...placed].reverse()) {
        await attempt(`put ${plugin.staged.id} back`, () => done.undo());
      }
    };
    try {
      for (const plugin of prepared) {
        placed.push({ plugin, done: await plugin.staged.place() });
      }
      if (enable === 'on_install') {
        const projects = await deps.projects();
        for (const { plugin } of placed) {
          for (const project of projects) {
            const outcome = await registry.enable(
              plugin.staged.id,
              project,
              plugin.staged.manifestHash,
            );
            if (outcome.changed) enabled.push({ id: plugin.staged.id, project });
          }
        }
      }
    } catch (error) {
      await undo();
      throw error;
    }
    const finish = async (): Promise<void> => {
      for (const { plugin, done } of placed) {
        await done.finish();
        await writeSituation(deps.events, logger, 'bundle.plugin.installed', {
          bundleId,
          plugin: plugin.staged.id,
          version: plugin.staged.version,
          source: sourceOf(plugin),
          reference: plugin.cited?.text ?? null,
          manifestHash: plugin.staged.manifestHash,
          enabledProjects: (registry.get(plugin.staged.id)?.projects ?? [])
            .filter((entry) => entry.state === 'active')
            .map((entry) => entry.project)
            .sort(),
          update: plugin.staged.installedBefore !== undefined,
        });
      }
    };
    return { saved: states(prepared), undo, finish };
  };

  return {
    name: PLUGINS_SECTION,

    files(value, settings) {
      return readValue(value, settings).files;
    },

    async prepare(files: readonly LoadedBundleFile[], context: PrepareContext) {
      const { cited } = readValue(context.value, context.settings);
      const prepared: PreparedPlugin[] = [];
      const discard = async (): Promise<void> => {
        for (const { staged } of prepared) await staged.discard();
      };
      try {
        // The embedded plugins: one per folder under `plugins/`.
        const folders = new Map<string, { path: string; bytes: Uint8Array }[]>();
        for (const file of files) {
          const [, folder = '', ...rest] = file.path.split('/');
          const list = folders.get(folder) ?? [];
          list.push({ path: rest.join('/'), bytes: file.bytes });
          folders.set(folder, list);
        }
        for (const [folder, list] of folders) {
          const path = `plugins/${folder}`;
          if (!list.some((file) => file.path === 'plugin.yaml')) {
            throw new BundleRejection(
              'section_invalid',
              path,
              `${path}: an embedded plugin has its plugin.yaml at ${path}/plugin.yaml`,
            );
          }
          const staged = await staging(path, () =>
            installer.stageEmbedded({ bundleId: context.bundleId, bundlePath: path, files: list }),
          );
          prepared.push({ staged, path, cited: undefined });
        }
        // The cited ones: fetched now to read their manifest, which is what the preview shows.
        for (const plugin of cited) {
          const staged = await staging(plugin.text, () =>
            installer.stageCited(plugin.text, context.bundleId),
          );
          prepared.push({ staged, path: plugin.text, cited: plugin });
          if (
            plugin.commit !== undefined &&
            (staged.origin.kind !== 'git' || staged.origin.commit !== plugin.commit)
          ) {
            throw new BundleRejection(
              'section_invalid',
              plugin.text,
              `${plugin.text}: the repository gave another commit than the one the bundle names`,
            );
          }
        }
        const seen = new Map<string, string>();
        for (const { staged, path } of prepared) {
          const before = seen.get(staged.id);
          if (before !== undefined) {
            throw new BundleRejection(
              'section_invalid',
              path,
              `${path}: the plugin "${staged.id}" is also in ${before}`,
            );
          }
          seen.set(staged.id, path);
        }
      } catch (error) {
        await discard();
        throw error;
      }
      const items: BundleItem[] = prepared.map(({ staged, path }) => ({
        ref: pluginRef(staged),
        path,
        description: staged.manifest.description ?? null,
        // The same value `commit` records in `plugins.json` and tells in `bundle.plugin.installed`.
        manifestHash: staged.manifestHash,
      }));
      const section: PreparedSection = {
        items,
        permissions: describePluginPermissions(prepared.map(({ staged }) => staged.manifest)),
        commit: () => commit(prepared, context.bundleId, context.settings.plugins.enable),
        discard,
        states: () => Promise.resolve(states(prepared)),
      };
      return section;
    },

    checkRemovable(context: InstalledSectionContext) {
      for (const ref of context.refs) {
        const view = registry.get(idOfRef(ref));
        if (view?.bundle?.id !== context.bundleId || view.projects.length === 0) continue;
        return Promise.reject(
          new Conflict(
            `the plugin ${view.id} is on in ${String(view.projects.length)} project(s); disable the bundle (or turn it off with ot plugin disable) first`,
          ),
        );
      }
      return Promise.resolve();
    },

    async remove(context: InstalledSectionContext, removed: (ref: string) => void) {
      for (const ref of context.refs) {
        const id = idOfRef(ref);
        // Already gone, or taken over by another owner: nothing of this bundle to remove.
        if (registry.get(id)?.bundle?.id === context.bundleId) {
          await installer.remove(id, { bundleId: context.bundleId });
        }
        removed(ref);
      }
    },

    async enable(context: InstalledSectionContext) {
      if (deps.settings().enable !== 'on_install') return;
      const projects = await deps.projects();
      for (const ref of context.refs) {
        const view = registry.get(idOfRef(ref));
        if (view?.bundle?.id !== context.bundleId) continue;
        for (const project of projects) {
          await registry.enable(view.id, project, view.manifestHash);
        }
      }
    },

    async disable(context: InstalledSectionContext) {
      for (const ref of context.refs) {
        const view = registry.get(idOfRef(ref));
        if (view?.bundle?.id !== context.bundleId) continue;
        for (const entry of view.projects) await registry.disable(view.id, entry.project);
      }
    },
  };
}
