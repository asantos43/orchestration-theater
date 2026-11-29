// SPDX-License-Identifier: MPL-2.0
import type { EventLog } from '@otheater/core';
import type { DaemonConfig } from './config.js';
import { applyHotSections, splitByReload } from './config-hot.js';
import { flattenLeaves, type AssembledConfig, type PlainObject } from './config-layers.js';
import type { Logger } from './logger.js';
import { writeSituation } from './situations.js';

/**
 * The one way a write of `config.yaml` reaches the running daemon (P23 of Phase 7, N188, N202 (c),
 * N208 item 3). `PUT /v1/config`, the confirmation of the setup assistant and the cadastro of an
 * Executor all edit the file through `config-edit.ts`, which hands back the validated result; each
 * of them then gives that result and the dotted paths it wrote to the reloader, which
 * - splits the paths into the ones that apply at once and the ones that wait for a restart
 *   (`config-hot.ts`);
 * - copies the hot parts into the configuration the daemon runs with, in place;
 * - lets the daemon re-read what it copied at the start (`onHot`: the spending caps);
 * - writes the event `config.changed {hot, restart}` when something was hot.
 * A hand edit of the file does not come through here: it waits for the restart.
 *
 * P11 of Phase 11c [proposta]: with `layers` the reloader assembles the layers again from the files
 * (the `config.yaml` the write just changed, the presets of the bundles, the edition) and copies
 * the hot parts of THAT configuration; the paths it reports are the ones the write named plus every
 * key whose value changed in the assembly (a preset that entered, a bundle that was disabled).
 * `remount` is the same without a write: the presets section calls it when a bundle is enabled,
 * disabled, installed or removed.
 */

/** What a write of the file tells the reloader. */
export interface ConfigChange {
  /** The validated configuration the write produced (what `editConfigFile` returns). */
  readonly next: DaemonConfig;
  /** The dotted paths the write set or removed. */
  readonly paths: readonly string[];
}

export interface ConfigReloadResult {
  /** The paths that already changed the running daemon. */
  readonly hot: readonly string[];
  /** The paths the file holds and the daemon reads at its next start. */
  readonly restart: readonly string[];
  readonly appliesOn: 'hot' | 'restart' | 'mixed';
}

export interface ConfigReloader {
  /** Takes the hot paths in, without announcing it: for the caller that writes its own event first. */
  readonly apply: (change: ConfigChange) => Promise<ConfigReloadResult>;
  /** Writes `config.changed` for a result of {@link ConfigReloader.apply}; nothing when no path was hot. */
  readonly announce: (result: ConfigReloadResult) => Promise<void>;
  /** `apply` and `announce`. */
  readonly reload: (change: ConfigChange) => Promise<ConfigReloadResult>;
  /** Assembles the layers again (nothing was written to `config.yaml`) and takes in what changed. */
  readonly remount: () => Promise<ConfigReloadResult>;
}

/** What the reloader needs to assemble the layers again (`config-layers.ts`). */
export interface ConfigLayersWiring {
  /** Reads the files and assembles the effective configuration. */
  readonly assemble: () => Promise<AssembledConfig>;
  /** Tells the event log what the assembly decided (`ConfigLayerAnnouncer.announce`). */
  readonly announce: (assembled: AssembledConfig) => Promise<void>;
  /** The assembly the daemon started with: what the first reload compares to. */
  readonly initial?: AssembledConfig | undefined;
}

export interface ConfigReloaderOptions {
  /** The configuration the daemon runs with. */
  readonly config: DaemonConfig;
  readonly events: Pick<EventLog, 'append'>;
  readonly logger: Logger;
  /**
   * Runs after the hot paths were copied in, with them, for what the daemon built from the
   * configuration at the start and can read again (the spending caps). It never fails the write:
   * the file is already written, so an error is logged and the paths stay hot.
   */
  readonly onHot?: ((hot: readonly string[]) => Promise<void> | void) | undefined;
  /** The layered configuration; without it the reloader copies the result of the write as before. */
  readonly layers?: ConfigLayersWiring | undefined;
}

/** The leaf paths whose value differs between two merged documents (both ways: added, changed, removed). */
export function changedPaths(before: PlainObject, after: PlainObject): string[] {
  const a = flattenLeaves(before, { keepEmpty: true });
  const b = flattenLeaves(after, { keepEmpty: true });
  const paths = new Set<string>();
  for (const [path, value] of b) {
    if (!a.has(path) || JSON.stringify(a.get(path)) !== JSON.stringify(value)) paths.add(path);
  }
  for (const path of a.keys()) if (!b.has(path)) paths.add(path);
  return [...paths].sort();
}

export function createConfigReloader(options: ConfigReloaderOptions): ConfigReloader {
  const { config, events, logger, onHot, layers } = options;
  let previous: PlainObject | undefined = layers?.initial?.raw;
  /** The configuration to copy from and the paths to split: the assembly when there are layers. */
  const resolve = async (
    change: ConfigChange,
  ): Promise<{ next: ConfigChange['next']; paths: readonly string[] }> => {
    if (layers === undefined) return change;
    try {
      const assembled = await layers.assemble();
      const moved = previous === undefined ? [] : changedPaths(previous, assembled.raw);
      previous = assembled.raw;
      await layers.announce(assembled);
      return { next: assembled.config, paths: [...new Set([...change.paths, ...moved])].sort() };
    } catch (error) {
      logger.error(
        { err: error },
        'config reload: could not assemble the layers, using the file alone',
      );
      return change;
    }
  };
  const apply = async (change: ConfigChange): Promise<ConfigReloadResult> => {
    const resolved = await resolve(change);
    const { hot, restart } = splitByReload(resolved.paths);
    if (hot.length > 0) {
      applyHotSections(config, resolved.next, hot);
      try {
        await onHot?.(hot);
      } catch (error) {
        logger.error(
          { err: error, hot },
          'config reload: could not apply the hot paths everywhere',
        );
      }
    }
    const appliesOn = restart.length === 0 ? 'hot' : hot.length === 0 ? 'restart' : 'mixed';
    return { hot, restart, appliesOn };
  };
  const announce = async (result: ConfigReloadResult): Promise<void> => {
    if (result.hot.length === 0) return;
    await writeSituation(events, logger, 'config.changed', {
      hot: [...result.hot],
      restart: [...result.restart],
    });
  };
  return {
    apply,
    announce,
    reload: async (change) => {
      const result = await apply(change);
      await announce(result);
      return result;
    },
    remount: async () => {
      const result = await apply({ next: config, paths: [] });
      await announce(result);
      return result;
    },
  };
}

/** The type the services take: only what they need of the reloader. */
export type ConfigReload = Pick<ConfigReloader, 'reload'>['reload'];
