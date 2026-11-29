// SPDX-License-Identifier: MPL-2.0
import { randomBytes } from 'node:crypto';
import { mkdir, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Conflict, InvalidInput, NotFound, type PluginManifest } from '@otheater/core';
import type { Logger } from '../logger.js';
import type { Env } from '../paths.js';
import type { PluginInstallSource } from './install-sources.js';
import { readPluginManifest } from './manifest-file.js';
import {
  pluginPaths,
  type PluginBundleOwner,
  type PluginOrigin,
  type PluginRegistry,
  type PluginView,
  type RegisterOutcome,
  type RegisteredPlugin,
} from './registry.js';
import {
  checkFolder,
  execRunner,
  fetchGit,
  fetchNpm,
  parseOrigin,
  resolveNpmCommand,
  type CommandRunner,
  type Fetched,
  type OriginSpec,
} from './sources.js';

/**
 * Installs, updates and removes plugins (N236, Phase 9, P4). It fetches from the origin into a
 * staging folder, checks the manifest with the P3 validator, puts the folder in its place and tells
 * the {@link PluginRegistry}. It never turns a plugin on: that is `enable`, which the Producer
 * approves after seeing what the plugin asks for.
 *
 * - `path`: the folder stays where it is (nothing is copied); the registry keeps its path and the
 *   hash of the manifest.
 * - `npm:<package>@<version>`: installed with `--ignore-scripts` and kept in
 *   `<data>/plugins/<id>/<version>/`; the registry keeps the version and the package hash.
 * - `git:<url>#<ref>`: cloned with no hooks, pinned to the commit the `ref` had, and kept in
 *   `<data>/plugins/<id>/<version>/` with no `.git`; the registry keeps the commit.
 *
 * `<version>` in the folder name is the one of the manifest. For npm it must be the version of the
 * package, so the folder name and the registry say the same thing.
 *
 * The bundles (Phase 11c, P6) install through {@link PluginInstaller.stageCited} and
 * {@link PluginInstaller.stageEmbedded}: the same fetch and checks, but in two steps (stage, then
 * `place`), so the bundle can show what the plugin asks for before anything is installed and can
 * undo the placement when a later part of its install fails. A plugin installed that way carries
 * the id of the bundle, and `update` and `remove` of it by hand are refused.
 */

export interface PluginInstallerOptions {
  readonly registry: PluginRegistry;
  readonly dataDir: string;
  /** `plugins.install.sources`: the origins this installer accepts. */
  readonly sources: readonly PluginInstallSource[];
  /** `plugins.install.timeout`, in milliseconds: the limit of each `npm` or `git` run. */
  readonly timeoutMs: number;
  /** `plugins.install.npm`: `auto` (default) or the path of npm (see {@link resolveNpmCommand}). */
  readonly npm?: string | undefined;
  /** The environment `npm` and `git` start from (filtered by {@link childEnv}). */
  readonly env: Env;
  /** What a relative folder is relative to. */
  readonly cwd: string;
  /** Runs `npm` and `git` (default: `execFile`). Tests give a recorder or the real one. */
  readonly runner?: CommandRunner | undefined;
  readonly logger?: Logger | undefined;
  /** The tool names of the frozen registry, for the validator of the manifest. */
  readonly frameworkToolNames?: Iterable<string> | undefined;
}

export interface InstallResult {
  readonly id: string;
  readonly version: string;
  readonly origin: PluginOrigin;
  readonly dir: string;
  readonly manifest: PluginManifest;
  readonly manifestHash: string;
  readonly outcome: RegisterOutcome;
}

export interface RemoveResult {
  readonly record: RegisteredPlugin;
  /** True when the folder of the plugin was deleted (npm and git); a local folder is never touched. */
  readonly folderDeleted: boolean;
}

/** A plugin fetched or unpacked to staging and checked, not yet in place (P6). */
export interface StagedPlugin {
  readonly id: string;
  readonly version: string;
  readonly manifest: PluginManifest;
  readonly manifestHash: string;
  readonly origin: PluginOrigin;
  /** The plugin of this id that is installed now, when there is one (placing it would update it). */
  readonly installedBefore: PluginView | undefined;
  /** Moves the folder to its place and registers it, owned by the bundle. */
  place(): Promise<PlacedPlugin>;
  /** Deletes the staging folder. Idempotent; never throws. */
  discard(): Promise<void>;
}

/** A staged plugin that is now in place. */
export interface PlacedPlugin {
  readonly result: InstallResult;
  /** Puts the registry and the folders back as they were before `place`. Best effort; never throws. */
  undo(): Promise<void>;
  /** Drops what the install replaced (the old folder) and the staging folder. Never throws. */
  finish(): Promise<void>;
}

export class PluginInstaller {
  readonly #options: PluginInstallerOptions;
  readonly #paths: ReturnType<typeof pluginPaths>;

  constructor(options: PluginInstallerOptions) {
    this.#options = options;
    this.#paths = pluginPaths(options.dataDir);
  }

  /** `ot plugin install <origin>`: a new plugin. An id that is installed is refused: use `update`. */
  async install(originText: string): Promise<InstallResult> {
    return await this.#fetchAndRegister(originText, undefined);
  }

  /**
   * `ot plugin update <id> [<origin>]`: a reinstall (N236). With no origin, the one the plugin was
   * installed from (a git `ref` is read again, so a branch brings its new commit; a local folder is
   * read again; an npm version is the same one). With an origin, the plugin comes from there from
   * now on, but its id must be the same. If the manifest changed, the projects that had the plugin
   * on stay off until it is enabled again (`needsApproval` in the result).
   */
  async update(id: string, originText?: string): Promise<InstallResult> {
    const record = this.#options.registry.get(id);
    if (record === undefined) throw new NotFound(`No plugin "${id}" is installed`);
    assertOwner(record, undefined);
    return await this.#fetchAndRegister(originText ?? originTextOf(record.origin), id);
  }

  /**
   * `ot plugin remove <id>`: forgets the plugin and deletes the folder it owns (never a local one).
   * A plugin that a bundle installed is removed only by that bundle (`options.bundleId`, P6).
   */
  async remove(
    id: string,
    options: { readonly bundleId?: string | undefined } = {},
  ): Promise<RemoveResult> {
    const current = this.#options.registry.get(id);
    if (current !== undefined) assertOwner(current, options.bundleId);
    const record = await this.#options.registry.remove(id);
    const folderDeleted = await this.#deleteManaged(record);
    return { record, folderDeleted };
  }

  // ---------------------------------------------------------------------------------------------

  /**
   * P6: fetches a plugin a bundle cites (`git:<url>#<ref>` or `npm:<name>@<version>`) to staging and
   * checks its manifest. A folder (`path:`) is not a citation. Nothing is installed: `place` does it,
   * `discard` lets go.
   */
  async stageCited(originText: string, bundleId: string): Promise<StagedPlugin> {
    const spec = parseOrigin(originText, this.#options.cwd);
    if (spec.source === 'path') {
      throw new InvalidInput(
        `${originText}: a bundle cites a plugin by git:<url>#<commit> or npm:<name>@<version>, not by a folder`,
      );
    }
    this.#assertSource(spec);
    const stage = this.#newStage();
    try {
      await mkdir(stage, { recursive: true });
      const fetched = await this.#fetchSpec(spec, stage);
      return await this.#stageInspected(stage, fetched, bundleId, originText);
    } catch (error) {
      await rm(stage, { recursive: true, force: true });
      throw error;
    }
  }

  /**
   * P6: unpacks the files of a plugin embedded in a bundle (`path` is relative to the folder of the
   * plugin, which has `plugin.yaml` at its root) to staging and checks its manifest. `bundlePath` is
   * where the folder is in the bundle, kept as the origin.
   */
  async stageEmbedded(input: {
    readonly bundleId: string;
    readonly bundlePath: string;
    readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  }): Promise<StagedPlugin> {
    const stage = this.#newStage();
    try {
      const root = join(stage, 'work');
      await mkdir(root, { recursive: true });
      for (const file of input.files) {
        const target = resolve(root, ...file.path.split('/'));
        const inside = relative(root, target);
        if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
          throw new InvalidInput(`${file.path} is outside the folder of the plugin`);
        }
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, file.bytes);
      }
      const fetched: Fetched = {
        root,
        relativeDir: '.',
        origin: { kind: 'bundle', bundleId: input.bundleId, path: input.bundlePath },
      };
      return await this.#stageInspected(stage, fetched, input.bundleId, input.bundlePath);
    } catch (error) {
      await rm(stage, { recursive: true, force: true });
      throw error;
    }
  }

  #newStage(): string {
    return join(this.#paths.staging, randomBytes(8).toString('hex'));
  }

  #assertSource(spec: OriginSpec): void {
    if (!this.#options.sources.includes(spec.source)) {
      throw new InvalidInput(
        `Installing from "${spec.source}" is off: plugins.install.sources is [${this.#options.sources.join(', ')}]`,
      );
    }
  }

  /** `git` and `npm` into `stage`. */
  async #fetchSpec(spec: Exclude<OriginSpec, { source: 'path' }>, stage: string): Promise<Fetched> {
    const context = {
      runner: this.#options.runner ?? execRunner,
      env: this.#options.env,
      timeoutMs: this.#options.timeoutMs,
      stage,
      // Only npm needs the lookup: a `git` install does not fail for a missing npm.
      npm: spec.source === 'npm' ? resolveNpmCommand({ configured: this.#options.npm }) : undefined,
    };
    return spec.source === 'npm' ? await fetchNpm(spec, context) : await fetchGit(spec, context);
  }

  async #fetchAndRegister(
    originText: string,
    updating: string | undefined,
  ): Promise<InstallResult> {
    const spec = parseOrigin(originText, this.#options.cwd);
    this.#assertSource(spec);
    const stage = this.#newStage();
    try {
      let fetched: Fetched | undefined;
      let origin: PluginOrigin;
      let dir: string;
      if (spec.source === 'path') {
        await checkFolder(spec.path);
        dir = await realpath(spec.path);
        origin = { kind: 'path', path: dir };
      } else {
        await mkdir(stage, { recursive: true });
        fetched = await this.#fetchSpec(spec, stage);
        origin = fetched.origin;
        dir = join(fetched.root, fetched.relativeDir);
      }

      const { manifest, hash } = await readPluginManifest(dir, {
        frameworkToolNames: this.#options.frameworkToolNames,
      });
      if (updating !== undefined && manifest.id !== updating) {
        throw new InvalidInput(
          `The plugin in ${originText} has id "${manifest.id}", not "${updating}": install it as a new plugin`,
        );
      }
      if (updating === undefined && this.#options.registry.get(manifest.id) !== undefined) {
        throw new Conflict(
          `The plugin "${manifest.id}" is already installed: use "ot plugin update ${manifest.id}"`,
        );
      }
      if (origin.kind === 'npm' && manifest.version !== origin.version) {
        throw new InvalidInput(
          `The package ${origin.name}@${origin.version} has a plugin.yaml with version ${manifest.version}: they must be the same`,
        );
      }

      const previous = this.#options.registry.get(manifest.id);
      if (fetched === undefined) {
        const outcome = await this.#options.registry.register({
          id: manifest.id,
          version: manifest.version,
          origin,
          dir,
          manifestHash: hash,
        });
        await this.#dropReplaced(previous, dir);
        return this.#result(manifest, hash, origin, dir, outcome);
      }

      const placed = await this.#place(stage, fetched, manifest, hash, undefined);
      await this.#dropReplaced(previous, placed.result.dir);
      return placed.result;
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }

  /** The checks every staged plugin of a bundle passes, then the object the bundle holds. */
  async #stageInspected(
    stage: string,
    fetched: Fetched,
    bundleId: string,
    originText: string,
  ): Promise<StagedPlugin> {
    const { manifest, hash } = await readPluginManifest(join(fetched.root, fetched.relativeDir), {
      frameworkToolNames: this.#options.frameworkToolNames,
    });
    const installedBefore = this.#options.registry.get(manifest.id);
    if (installedBefore !== undefined && installedBefore.bundle?.id !== bundleId) {
      throw new Conflict(
        `The plugin "${manifest.id}" in ${originText} is already installed${
          installedBefore.bundle === undefined
            ? ' (by "ot plugin install")'
            : ` by the bundle ${installedBefore.bundle.id}`
        }: remove it first`,
      );
    }
    const { origin } = fetched;
    if (origin.kind === 'npm' && manifest.version !== origin.version) {
      throw new InvalidInput(
        `The package ${origin.name}@${origin.version} has a plugin.yaml with version ${manifest.version}: they must be the same`,
      );
    }
    const owner: PluginBundleOwner = { id: bundleId, approvedManifestHash: hash };
    return {
      id: manifest.id,
      version: manifest.version,
      manifest,
      manifestHash: hash,
      origin,
      installedBefore,
      place: async () => await this.#place(stage, fetched, manifest, hash, owner),
      discard: async () => {
        await rm(stage, { recursive: true, force: true }).catch(() => undefined);
      },
    };
  }

  /**
   * Puts the fetched folder in `<data>/plugins/<id>/<version>/` and registers it. An older folder
   * of the same version is moved aside first (into `stage`) and comes back if the registry cannot be
   * written, or if the caller undoes the placement.
   */
  async #place(
    stage: string,
    fetched: Fetched,
    manifest: PluginManifest,
    hash: string,
    owner: PluginBundleOwner | undefined,
  ): Promise<PlacedPlugin> {
    const { registry } = this.#options;
    const finalRoot = join(this.#paths.dir, manifest.id, manifest.version);
    const finalDir = join(finalRoot, fetched.relativeDir);
    const aside = join(stage, 'replaced');
    await mkdir(dirname(finalRoot), { recursive: true });
    const hadOlder = await exists(finalRoot);
    if (hadOlder) await rename(finalRoot, aside);
    let outcome: RegisterOutcome;
    try {
      await rename(fetched.root, finalRoot);
      outcome = await registry.register({
        id: manifest.id,
        version: manifest.version,
        origin: fetched.origin,
        dir: finalDir,
        manifestHash: hash,
        bundle: owner,
      });
    } catch (error) {
      await rm(finalRoot, { recursive: true, force: true });
      if (hadOlder) await rename(aside, finalRoot);
      throw error;
    }
    const { previous } = outcome;
    return {
      result: this.#result(manifest, hash, fetched.origin, finalDir, outcome),
      undo: async () => {
        try {
          if (previous === undefined) await registry.remove(manifest.id);
          else {
            await registry.register({
              id: previous.id,
              version: previous.version,
              origin: previous.origin,
              dir: previous.dir,
              manifestHash: previous.manifestHash,
              bundle: previous.bundle,
            });
          }
          await rm(finalRoot, { recursive: true, force: true });
          if (hadOlder) await rename(aside, finalRoot);
          // The folder of the id, when nothing else is in it (`rmdir` only removes an empty one).
          else await rmdir(dirname(finalRoot)).catch(() => undefined);
        } catch (error) {
          this.#options.logger?.error(
            { err: error, id: manifest.id },
            'the placement of a plugin could not be undone',
          );
        }
      },
      finish: async () => {
        try {
          await this.#dropReplaced(previous, finalDir);
        } catch (error) {
          this.#options.logger?.warn(
            { err: error, id: manifest.id },
            'the folder of the replaced plugin could not be deleted',
          );
        }
        await rm(stage, { recursive: true, force: true }).catch(() => undefined);
      },
    };
  }

  #result(
    manifest: PluginManifest,
    manifestHash: string,
    origin: PluginOrigin,
    dir: string,
    outcome: RegisterOutcome,
  ): InstallResult {
    this.#options.logger?.info(
      { id: manifest.id, version: manifest.version, origin: origin.kind },
      outcome.kind === 'installed' ? 'plugin installed' : 'plugin updated',
    );
    return {
      id: manifest.id,
      version: manifest.version,
      origin,
      dir,
      manifest,
      manifestHash,
      outcome,
    };
  }

  /** After an update: the folder of the old version goes, unless it is the one now in use. */
  async #dropReplaced(
    previous: { readonly dir: string } | undefined,
    current: string,
  ): Promise<void> {
    if (previous === undefined || previous.dir === current) return;
    await this.#deleteFolderOf(previous.dir);
  }

  async #deleteManaged(record: RegisteredPlugin): Promise<boolean> {
    if (record.origin.kind === 'path') return false;
    return await this.#deleteFolderOf(record.dir);
  }

  /**
   * Deletes `<data>/plugins/<id>/<version>` given the folder of the plugin inside it. Only inside
   * `<data>/plugins`: a path from outside (a hand-edited `plugins.json`) is never deleted.
   */
  async #deleteFolderOf(dir: string): Promise<boolean> {
    const rel = relative(this.#paths.dir, dir);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
    const [id, version] = rel.split(/[\\/]/);
    if (id === undefined || version === undefined || id.startsWith('.')) return false;
    await rm(join(this.#paths.dir, id, version), { recursive: true, force: true });
    return true;
  }
}

/** The origin as the Producer would write it again (what `update` with no argument reinstalls). */
export function originTextOf(origin: PluginOrigin): string {
  switch (origin.kind) {
    case 'path':
      return `path:${origin.path}`;
    case 'npm':
      return `npm:${origin.name}@${origin.version}`;
    case 'git':
      return `git:${origin.url}#${origin.ref}`;
    case 'bundle':
      return `bundle:${origin.bundleId}/${origin.path}`;
  }
}

/**
 * A plugin a bundle installed is changed only through that bundle (P6): `update` and `remove` by
 * hand are refused. `bundleId` is the bundle asking, when it is one.
 */
function assertOwner(
  record: { readonly id: string; readonly bundle?: PluginBundleOwner | undefined },
  bundleId: string | undefined,
): void {
  if (record.bundle?.id === bundleId) return;
  if (record.bundle === undefined) {
    throw new Conflict(
      `The plugin "${record.id}" was not installed by the bundle ${String(bundleId)}`,
    );
  }
  throw new Conflict(
    `The plugin "${record.id}" belongs to the bundle ${record.bundle.id}: update or remove the bundle instead`,
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
